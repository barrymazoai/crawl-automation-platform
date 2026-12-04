import type {
  CatalogPolicy,
  PlatformContext,
  PlatformProduct,
  StorePlatform,
} from "@crawl-automation/channels-core";
import type { ListScroll } from "@crawl-automation/platform";
import { dtcPreparationScript } from "./page-preparation.js";

/**
 * Which reader captures a site's products: the platform reader in one Ego page read, the Codex capture agent, or
 * (owner 2026-12-03, KAN-311) the platform reader over HTTP on the pipeline worker, listed from the site's sitemap.
 */
export type DtcCaptureRoute = "platform" | "agent" | "http";

export interface DtcSitePolicy {
  siteKey: string;
  /** Retain a pre-existing single-brand policy when discovered catalogs share its domain. */
  legacySite?: DtcSitePolicy;
  kind: "single-brand" | "multi-brand";
  platform: StorePlatform | "custom" | "unverified";
  /**
   * Owner 2026-10-20: Shopify sites default to the platform reader (facts block, original images and variants from the
   * store's own data, as Swanson does); every other platform stays on the agent until its reader is proven on real
   * pages. A stored or private setting may override a reader-backed site; custom stores always use the agent.
   */
  capture: DtcCaptureRoute;
  origins: readonly string[];
  /** An `http` site's own sitemap address, when not the platform's usual one (KAN-311). */
  sitemapUrl?: string | undefined;
  catalogUrl: string | null;
  brands: readonly DtcBrandCatalog[];
  imageOrigins: readonly string[];
  productPath: RegExp;
  productSelector?: string;
  catalog: Omit<CatalogPolicy, "url">;
  scroll: ListScroll;
  /** A site's small extraction hook, still pure and still reading the retained DOM. */
  readProduct?: (document: Document, context: PlatformContext) => PlatformProduct;
}

export interface DtcBrandCatalog {
  brand: string;
  catalogUrl: string;
  /** The brand family whose own site lists this catalog; the catalog names the brand (brand enrichment, KAN-253). */
  ownerBrand?: string | undefined;
}

type SiteInput = Pick<DtcSitePolicy, "siteKey" | "platform"> &
  Partial<
    Omit<DtcSitePolicy, "siteKey" | "platform" | "kind" | "catalogUrl" | "brands" | "capture">
  > & { capture?: DtcCaptureRoute | undefined } & (
    | { kind?: "single-brand"; catalogUrl: string | null; brands?: never }
    | { kind: "multi-brand"; brands: readonly DtcBrandCatalog[]; catalogUrl?: never }
  );

export const DTC_PAGE_LIMITS = { maxBytes: 6 * 1024 * 1024, timeoutMs: 75_000 };
export const DTC_BROWSER_POLICY = {
  // A theme names its main content its own way (Blocks #main-content, Bevko .main-content: every read waited the whole
  // 75 s and was cancelled, 2026-10-27); every Shopify theme renders its sections in the server HTML.
  readySelector:
    'main, #MainContent, .site-main, #main-content, .main-content, [role="main"], [id^="shopify-section-"]',
  preparationScript: dtcPreparationScript(),
};

const catalog = {
  catalogSelector: [
    "#product-grid",
    ".collection .grid",
    "ul.products",
    "[data-product-grid]",
    ".product-sec .prod-row",
    ".product-list--collection",
  ].join(", "),
  productLinkSelector:
    'a[href*="/products/"]:not(.trust-score-badge), a.woocommerce-LoopProduct-link',
  nextSelector:
    'a[rel="next"], .pagination a.next, a.next.page-numbers, .pagination a[aria-label="Next page" i]',
  emptySelector:
    '.collection--empty, .woocommerce-info[data-empty="true"], [data-catalog-empty="true"]',
};
const scroll: ListScroll = {
  itemSelector: "",
  moreTexts: ["Load more", "Show more", "View more"],
  maxRounds: 40,
  stableRounds: 3,
  settleMs: 800,
};

function catalogItemSelector(policy: DtcSitePolicy["catalog"]): string {
  return policy.catalogSelector
    .split(",")
    .flatMap((root) =>
      policy.productLinkSelector.split(",").map((link) => `${root.trim()} ${link.trim()}`),
    )
    .join(", ");
}

const STORE_PRODUCT_PATH = /^\/(?:collections\/[^/]+\/)?products?\/[^/]+\/?$/;
/**
 * Owner 2026-10-08: a custom-built store can name product pages freely (PureTrim: /cardio9.cfm,
 * /starterpaks/30-day-cleanse.cfm; dherbs: /store/full-body-cleanse-p-1.html and /featured/full-body-cleanse/).
 * Any non-root path may be a product address; catalog and product evidence decide whether it is one.
 */
const CUSTOM_PRODUCT_PATH = /^\/[^/?#][^?#]*$/;

/**
 * BigCommerce names a product page by its slug alone (/caffeine/), Wix by /product-page/<slug>. A WooCommerce store
 * may rename its product base (vousvitamin.com: /shop/<slug>/); on the `http` and `platform` routes its products are
 * listed from its own Store API permalinks or sitemap (KAN-311), so any page path is accepted there.
 */
function productPathOf(site: SiteInput): RegExp {
  if (site.platform === "shopify") {
    return STORE_PRODUCT_PATH;
  }
  return site.platform === "woocommerce" && site.capture !== "http" && site.capture !== "platform"
    ? STORE_PRODUCT_PATH
    : CUSTOM_PRODUCT_PATH;
}

/** An unverified site is addressable, but reading waits for its browser-checked policy. */
export function dtcSitePolicy(site: SiteInput): DtcSitePolicy {
  const origins = site.origins ?? [`https://${site.siteKey}`];
  const listing = site.catalog ?? catalog;
  return {
    kind: "single-brand",
    catalogUrl: null,
    brands: [],
    origins,
    imageOrigins: [...origins, "https://cdn.shopify.com"],
    productPath: productPathOf(site),
    ...site,
    capture:
      site.platform === "custom" ? "agent" : (site.capture ?? defaultCaptureRoute(site.platform)),
    catalog: listing,
    scroll: site.scroll ?? { ...scroll, itemSelector: catalogItemSelector(listing) },
  };
}

function defaultCaptureRoute(platform: DtcSitePolicy["platform"]): DtcCaptureRoute {
  return platform === "shopify" ? "platform" : "agent";
}

/** Private configured sites; API-discovered sources are loaded from their persisted policies. */
export const DTC_SITES: readonly DtcSitePolicy[] = [];
