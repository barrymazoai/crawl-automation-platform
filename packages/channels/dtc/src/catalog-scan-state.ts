import type {
  ListedProduct,
  ListingPage,
  ListingScanContext,
  ListingScanMetrics,
  ListingScanOutcome,
} from "@crawl-automation/channels-core";
import type { ListingPolicyRequest } from "@crawl-automation/channels-core";
import { MAX_PRODUCTS } from "./catalog-sitemap-plan.js";
import type { DtcSitePolicy } from "./site-policy.js";

/**
 * One HTTP catalog scan of a DTC site (KAN-311): every read archived before it is parsed, every listed product page
 * counted once, up to the scan's product cap. Sitemaps and store APIs share it.
 */
export interface CatalogScan {
  site: DtcSitePolicy;
  /** The metrics' read name: "sitemap" or "store-api". */
  read: string;
  attempts: ListingScanMetrics["attempts"];
  pages: ListingPage[];
  products: Map<string, ListedProduct>;
  credits: number;
  capped: boolean;
}

export function catalogScan(site: DtcSitePolicy, read: string): CatalogScan {
  return { site, read, attempts: [], pages: [], products: new Map(), credits: 0, capped: false };
}

/** One archived read of the scan; its attempt is recorded once its body has been judged. */
export async function readCatalog(
  scan: CatalogScan,
  context: ListingScanContext,
  request: ListingPolicyRequest,
) {
  context.signal.throwIfAborted();
  const read = await context.read(request);
  scan.credits += read.creditCost ?? 0;
  return {
    read,
    record: (empty: boolean) =>
      scan.attempts.push({
        read: scan.read,
        page: scan.attempts.length + 1,
        attempt: 1,
        url: request.url,
        archiveKey: read.archiveKey,
        creditCost: read.creditCost,
        fromArchive: read.fromArchive,
        empty,
        code: null,
      }),
  };
}

/** One page's products, added to the scan up to its product cap. */
export function addCatalogPage(scan: CatalogScan, listed: ListedProduct[], cards: number): void {
  for (const product of listed) {
    if (scan.products.size >= MAX_PRODUCTS) {
      scan.capped = true;
      break;
    }
    scan.products.set(product.listingId, product);
  }
  scan.pages.push({
    products: listed,
    cards,
    pageNumber: scan.pages.length + 1,
    nextPage: null,
    statedTotal: null,
  });
}

/** No product is never a complete scan; a capped scan is incomplete (its missing listings are not delisted). */
export function catalogOutcome(scan: CatalogScan): ListingScanOutcome {
  const { products, pages } = scan;
  const code = !products.size
    ? "BRAND_SCAN.CATALOG_EMPTY"
    : scan.capped
      ? "BRAND_SCAN.PAGE_LIMIT"
      : null;
  return {
    pages,
    credits: scan.credits,
    complete: code === null,
    statedTotal: null,
    cooldownRequested: false,
    code,
    metrics: {
      storeId: scan.site.siteKey,
      readsFinished: code === null,
      attempts: scan.attempts,
      reads: [
        {
          read: scan.read,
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
