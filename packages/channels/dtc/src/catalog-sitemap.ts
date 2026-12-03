import {
  brandScanErrors,
  type BrandScanReader,
  type ListedProduct,
  type ListingPage,
  type ListingScanContext,
  type ListingScanMetrics,
  type ListingScanOutcome,
} from "@crawl-automation/channels-core";
import { dtcBrandSourceUrl } from "./address.js";
import {
  listedProduct,
  MAX_PRODUCTS,
  MAX_SITEMAP_BYTES,
  MAX_SITEMAPS,
  sitemapDocument,
  sitemapPlan,
  type SitemapPlan,
} from "./catalog-sitemap-plan.js";
import type { DtcSitePolicy } from "./site-policy.js";

/** What one sitemap read found: its archived attempt, and its product page (or its child sitemaps). */
interface SitemapState {
  site: DtcSitePolicy;
  plan: SitemapPlan;
  origin: string;
  attempts: ListingScanMetrics["attempts"];
  pages: ListingPage[];
  products: Map<string, ListedProduct>;
  pending: { url: string; typed: boolean }[];
  seen: Set<string>;
  credits: number;
  capped: boolean;
}

function recordAttempt(
  state: SitemapState,
  attempt: { url: string; read: Awaited<ReturnType<ListingScanContext["read"]>>; empty: boolean },
): void {
  const { read } = attempt;
  state.attempts.push({
    read: "sitemap",
    page: state.seen.size,
    attempt: 1,
    url: attempt.url,
    archiveKey: read.archiveKey,
    creditCost: read.creditCost,
    fromArchive: read.fromArchive,
    empty: attempt.empty,
    code: null,
  });
}

/** This sitemap's product pages, added to the scan up to its product cap. */
function addProducts(
  state: SitemapState,
  locs: readonly string[],
  typed: boolean,
): ListedProduct[] {
  const listed = locs
    .map((loc) => listedProduct(loc, { site: state.site, plan: state.plan, typed }))
    .filter((product) => product !== null);
  for (const product of listed) {
    if (state.products.size >= MAX_PRODUCTS) {
      state.capped = true;
      break;
    }
    state.products.set(product.listingId, product);
  }
  return listed;
}

async function readSitemap(
  state: SitemapState,
  next: { url: string; typed: boolean },
  context: ListingScanContext,
): Promise<void> {
  state.seen.add(next.url);
  context.signal.throwIfAborted();
  const read = await context.read({
    url: next.url,
    label: `sitemap-${state.seen.size}`,
    answer: "xml",
    maxBytes: MAX_SITEMAP_BYTES,
  });
  state.credits += read.creditCost ?? 0;
  const sitemap = sitemapDocument(read.body);
  recordAttempt(state, { url: next.url, read, empty: sitemap.locs.length === 0 });
  if (sitemap.kind === "index") {
    state.pending.push(...childSitemaps(state, sitemap.locs));
    return;
  }
  const listed = addProducts(state, sitemap.locs, next.typed);
  state.pages.push({
    products: listed,
    cards: sitemap.locs.length,
    pageNumber: state.pages.length + 1,
    nextPage: null,
    statedTotal: null,
  });
}

/** Only the index's own product sitemaps, on the same site. */
function childSitemaps(state: SitemapState, locs: readonly string[]) {
  return locs
    .filter((loc) => state.plan.productSitemap.test(loc) && URL.canParse(loc))
    .filter((loc) => new URL(loc).origin === state.origin)
    .map((loc) => ({ url: loc, typed: true }));
}

function outcome(state: SitemapState): ListingScanOutcome {
  const { products, pages } = state;
  const code = !products.size
    ? "BRAND_SCAN.SITEMAP_NO_PRODUCTS"
    : state.capped
      ? "BRAND_SCAN.PAGE_LIMIT"
      : null;
  return {
    pages,
    credits: state.credits,
    complete: code === null,
    statedTotal: null,
    cooldownRequested: false,
    code,
    metrics: {
      storeId: state.site.siteKey,
      readsFinished: code === null,
      attempts: state.attempts,
      reads: [
        {
          read: "sitemap",
          pages: pages.length,
          cards: pages.reduce((sum, page) => sum + page.cards, 0),
          products: products.size,
          availableCounts: [],
          succeeded: code === null,
          code,
        },
      ],
      unionSize: products.size,
    },
  };
}

export async function readSitemapCatalog(
  site: DtcSitePolicy,
  context: ListingScanContext,
): Promise<ListingScanOutcome> {
  const origin = new URL(context.sourceUrl).origin;
  const plan = sitemapPlan(site, origin);
  const state: SitemapState = {
    site,
    plan,
    origin,
    attempts: [],
    pages: [],
    products: new Map(),
    pending: [{ url: plan.start, typed: false }],
    seen: new Set(),
    credits: 0,
    capped: false,
  };
  for (let next = state.pending.shift(); next; next = state.pending.shift()) {
    if (state.seen.has(next.url)) {
      continue;
    }
    if (state.seen.size >= MAX_SITEMAPS) {
      state.capped = true;
      break;
    }
    await readSitemap(state, next, context);
  }
  return outcome(state);
}

/** The HTTP brand-scan reader of one `http` site; its own `readList` replaces page-numbered listing. */
export function dtcSitemapScan(site: DtcSitePolicy): BrandScanReader {
  const unused = () => {
    throw brandScanErrors.create("BRAND_SCAN.URL");
  };
  return {
    sourceUrl: (url) => dtcBrandSourceUrl(url, [site]),
    origins: site.origins,
    answer: "xml",
    maxPages: MAX_SITEMAPS,
    maxBytes: MAX_SITEMAP_BYTES,
    pageUrl: unused,
    parsePage: unused,
    complete: (pages) => pages.length > 0,
    readList: (context) => readSitemapCatalog(site, context),
  };
}
