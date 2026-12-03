import { dtcLabelCoreV5 } from "./label-core.js";
import {
  ANY_HTTPS_ORIGIN,
  completeFacts,
  channelErrors,
  nonSupplementPath,
  pageBreadcrumbs,
  type ChannelAdapter,
  type FetchedPage,
  type ParsedProduct,
} from "@crawl-automation/channels-core";
import { dtcBrandSourceUrl, dtcProductAddress, siteForUrl, siteForBrandUrl } from "./address.js";
import { dtcEvidence, type DtcRendered } from "./evidence.js";
import { dtcDocument, dtcPageIdentity, readDtcProduct } from "./product.js";
import { DTC_PAGE_LIMITS, DTC_SITES, type DtcSitePolicy } from "./site-policy.js";
import { dtcBrandEvidence } from "./brand-evidence.js";
import {
  assertDtcBrandSource,
  dtcBrandSource,
  dtcBrandSources,
  type DtcBrandSource,
} from "./brand-source.js";
import { dtcBrandSighting } from "./brand-sighting.js";
import { dtcProjection, readDtcProjection } from "./projection.js";
import { dtcHttpCatalogScan } from "./catalog-store-api.js";

export interface DtcAdapter extends ChannelAdapter<DtcRendered> {
  readonly brandSources: readonly DtcBrandSource[];
  forBrandSource(sourceUrl: string): DtcAdapter;
}

function parsedProduct(
  page: FetchedPage,
  sites: readonly DtcSitePolicy[],
  source: DtcBrandSource | null,
): ParsedProduct<DtcRendered> {
  const site = siteForUrl(page.url, sites);
  const product = readDtcProduct(page, sites);
  const brandEvidence = dtcBrandEvidence(site, product.brandRaw, source);
  const evidence = dtcEvidence(product, site, brandEvidence);
  const selected = evidence.factsCandidates.find((entry) => entry.scope === "selected-product");
  const facts = completeFacts(selected?.html ?? null);
  const neverCollect = neverCollectPath(pageBreadcrumbs(dtcDocument(page.html)), product.storeType);
  return {
    channel: "dtc",
    identity: { listingId: evidence.listingId, variantId: evidence.variantId },
    rendered: {
      evidence,
      facts,
      platform: product.platform,
      siteKey: site.siteKey,
      productId: product.productId,
      brandEvidence,
    },
    evidence,
    commerce: {
      ...product.commerce,
      context: [
        ...product.commerce.context,
        `dtc-site:${site.siteKey}`,
        `dtc-seller:${site.siteKey}`,
      ],
    },
    // Step 2 (owner 2026-10-21): the other variants are handed back for discovery; the page's own selected variant
    // is this task's identity and must not be queued a second time under its `?variant=` address.
    variants: product.variants
      .filter((variant) => variant.id !== product.selectedVariantId)
      .map((variant) => dtcProductAddress(variant.url, sites)),
    facts,
    ...(product.categories?.length ? { categories: product.categories } : {}),
    ...(neverCollect ? { neverCollect } : {}),
  };
}

/**
 * Store filings outside supplements, exact names, case-insensitive; pet supplements are deliberately not listed.
 * Owner 2026-10-20: the names came from store product types, tags and breadcrumbs (69 `CHANNEL.LABEL_NO_SOURCE`
 * attempts since 2026-10-05 were essential oils, gift cards and the like). Owner 2026-10-24: teas. Owner 2026-10-25:
 * a store breadcrumb or product type naming one of these ends the product at capture; a free-form tag naming one
 * still only turns a label Review into "not a supplement" (DTC_OUTSIDE_SUPPLEMENT_CATEGORIES below).
 */
export const DTC_NEVER_COLLECT_CATEGORIES: readonly string[] = [
  "Teas",
  // Owner 2026-10-25: clear non-supplement categories end at capture; the three broad categories below wait for label Review.
  "Gift Card",
  "Gift Cards",
  "Apparel",
  "Clothing",
  "Merchandise",
  "Merch",
  "Essential Oil",
  "Essential Oils",
  "Aromatherapy",
  // naturestruth.com 2026-10-21: its oils are typed by their name ("Peppermint") and tagged by use; these tags
  // name external uses only (a diffuser, a spray, a massage or topical oil), never a supplement.
  "Diffuser",
  "Aroma Spray",
  "Air Freshener",
  "Topical Oil",
  "Massage",
  "Carrier Oil",
  "Skin Care",
  "Skincare",
  "Hair Care",
  "Body Care",
  "Cosmetics",
  "Books",
  "Equipment",
  "Devices",
  // lovewellness.com 2026-10-21: product-scoped collection names in its inline analytics item.
  "Skincare for Down There™",
  "Sprays & Cleansers",
  // womaness.com 2026-10-21: exact Shopify product types (Daily V Soothe; Gold Vibes in page analytics; Overnight
  // Magic / Clean Slate "Face Cream", Fountain of Glow "Vitamin C Serum", Let's Neck "Neck and Decollete cream",
  // Eye Opener "Eye Cream > Smoothing and Brightening > Hydrating"). Layered types compare by their first segment.
  "Vaginal Moisturizer",
  "Vibrator",
  "Face Cream",
  "Vitamin C Serum",
  "Neck and Decollete cream",
  "Eye Cream",
  // dherbs.com 2026-10-24: exact store breadcrumb categories outside supplements.
  "Ebooks",
  "Gift Certificates",
  "Aromatherapy Inhalers",
  // dherbs.com 2026-10-25 (owner: change it): shirts, hoodies and tights, aura sprays, bath drops, candles and the
  // Club Dherbs membership reached the label stage and ended in Review (13 of the 48 after the full requeue).
  "Activewear",
  "Aura Sprays",
  "Bath Drops (Essential Oil)",
  "Candles",
  "Club Dherbs",
];

/** Match only a store breadcrumb or the platform product type; free-form tags stay out of this rule. */
export function neverCollectPath(breadcrumb: string[], storeType?: string): string[] | null {
  return (
    (nonSupplementPath(breadcrumb.slice(0, -1), DTC_NEVER_COLLECT_CATEGORIES)
      ? breadcrumb
      : null) ?? nonSupplementPath(storeType ? [storeType] : [], DTC_NEVER_COLLECT_CATEGORIES)
  );
}

/** Broad store categories end only when their label step returns Review. */
export const DTC_NON_SUPPLEMENT_CATEGORIES: readonly string[] = [
  "Beauty",
  "Hygiene And Beauty",
  "Accessories",
];

/** Every outside-supplement name, for the label-Review rule (tags included) and skipping the scope model. */
export const DTC_OUTSIDE_SUPPLEMENT_CATEGORIES: readonly string[] = [
  ...DTC_NEVER_COLLECT_CATEGORIES,
  ...DTC_NON_SUPPLEMENT_CATEGORIES,
];

/** Owner 2026-10-24: dherbs.com files kits as multi-product bundles. */
export const DTC_BUNDLE_CATEGORIES: readonly string[] = [
  "Cleanses and Regimens",
  "Dherbs 180 Challenge",
];

/** One registry entry for all configured DTC sites: Ego for browser sites, ScraperAPI for `http` sites. */
export function createDtcAdapter(
  sites: readonly DtcSitePolicy[] = DTC_SITES,
  sourceUrl?: string,
): DtcAdapter {
  const source = sourceUrl ? dtcBrandSource(sourceUrl, sites) : null;
  const scopedSites = source ? [siteForBrandUrl(source.catalogUrl, sites)] : sites;
  // Single-brand parsing keeps its original evidence/projection, even with a task-bound address policy.
  const productSource = scopedSites[0]?.kind === "multi-brand" ? source : null;
  const scope = { sites: scopedSites, source: productSource };
  const route = captureRoute(source ? scopedSites[0] : undefined);
  return {
    id: "dtc",
    brandSources: source ? [source] : dtcBrandSources(sites),
    forBrandSource: (url) => createDtcAdapter(sites, url),
    assertBrandSource: (entry) => assertDtcBrandSource(entry, scopedSites),
    captureModes: [route.mode],
    scanCapture: (url) => {
      dtcBrandSourceUrl(url, scopedSites);
      if (source && url !== source.catalogUrl) {
        throw channelErrors.create("CHANNEL.URL_REJECTED", { details: { url } });
      }
      return route.mode;
    },
    ...route.scan,
    httpPolicy: {
      origins: [...new Set(scopedSites.flatMap((site) => site.origins))],
      ...DTC_PAGE_LIMITS,
    },
    // Owner 2026-10-08: DTC product images may be downloaded from any image server, no host allowlist.
    fileOrigins: [ANY_HTTPS_ORIGIN],
    productAddress: (url) => dtcProductAddress(url, scopedSites),
    pageIdentity: (page) => dtcPageIdentity(page, scopedSites),
    pageSighting: (page) => dtcBrandSighting(page, scope),
    parseProduct: (page) => parsedProduct(page, scopedSites, productSource),
    externalId: (parsed) => parsed.identity.listingId,
    // Step 2 (owner 2026-10-21): one variant per URL, as Swanson; a captured page's other variants join the queue.
    discoversVariants: true,
    nonSupplementCategories: DTC_OUTSIDE_SUPPLEMENT_CATEGORIES,
    planning: dtcPlanning(scope),
  };
}

/**
 * Owner 2026-12-03 (KAN-311): a source on an `http` site is listed from its sitemap and captured over HTTP on the
 * pipeline worker; every other source stays on the browser worker exactly as before.
 */
function captureRoute(site: DtcSitePolicy | undefined) {
  return site?.capture === "http"
    ? { mode: "http" as const, scan: { brandScan: dtcHttpCatalogScan(site) } }
    : { mode: "browser" as const, scan: {} };
}

function dtcPlanning(
  scope: Parameters<typeof readDtcProjection>[2],
): NonNullable<DtcAdapter["planning"]> {
  return {
    channel: "dtc",
    parserVersion: "dtc-rendered/1",
    projectionModule: "dtc.browser-projection",
    projection: dtcProjection,
    read: (projection, url, owner) => readDtcProjection(projection, { url, owner }, scope),
    corePolicy: "dtc-label-core/5",
    labelCore: dtcLabelCoreV5,
  };
}

export const dtcAdapter = createDtcAdapter();
