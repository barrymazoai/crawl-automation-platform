import {
  brandScanErrors,
  readShopifyCatalogPage,
  platformPageErrors,
  type BrandScanReader,
  type ListingScanContext,
  type ListingScanOutcome,
} from "@crawl-automation/channels-core";
import { errorCodeOf } from "@crawl-automation/platform";
import { dtcBrandSourceUrl, shopifyCatalogPageUrl } from "./address.js";
import { listedPage, MAX_SITEMAP_BYTES, MAX_SITEMAPS } from "./catalog-sitemap-plan.js";
import { readSitemapCatalog } from "./catalog-sitemap.js";
import { addCatalogPage, catalogOutcome, catalogScan, readCatalog } from "./catalog-scan-state.js";
import type { DtcSitePolicy } from "./site-policy.js";

const MAX_API_PAGES = 50;
const MAX_API_BYTES = 20 * 1024 * 1024;

/**
 * A WooCommerce Store API that is missing, closed, refused or answers something else (Life Nutrients 2026-12-03: 503
 * through ScraperAPI) leaves the store's sitemap to list it; a cancelled or over-budget scan does not.
 */
const STORE_API_CLOSED: ReadonlySet<string> = new Set([
  "BRAND_SCAN.NOT_FOUND",
  "BRAND_SCAN.HTTP_STATUS",
  "BRAND_SCAN.NOT_JSON",
  "BRAND_SCAN.ACCESS_CHALLENGE",
  "BRAND_SCAN.ENCODING",
  "DTC.CATALOG_JSON_INVALID",
  "SCRAPERAPI.PROVIDER_FAILURE",
]);

/** A platform's own product list: its page addresses, and the product pages one page names. */
interface StoreApi {
  pageSize: number;
  pageUrl(page: number): string;
  productUrls(body: string): string[];
}

function shopifyApi(site: DtcSitePolicy, sourceUrl: string): StoreApi {
  const origin = new URL(sourceUrl).origin;
  return {
    pageSize: 250,
    pageUrl: (page) => shopifyCatalogPageUrl(sourceUrl, site, page),
    productUrls: (body) =>
      readShopifyCatalogPage(body).map((product) => `${origin}/products/${product.handle}`),
  };
}

/** WooCommerce Store API (public, no key): /wp-json/wc/store/v1/products, each product with its own permalink. */
function wooApi(sourceUrl: string): StoreApi {
  const origin = new URL(sourceUrl).origin;
  return {
    pageSize: 100,
    pageUrl: (page) => `${origin}/wp-json/wc/store/v1/products?per_page=100&page=${page}`,
    productUrls: (body) => {
      let value: unknown;
      try {
        value = JSON.parse(body);
      } catch (cause) {
        throw platformPageErrors.create("DTC.CATALOG_JSON_INVALID", { cause });
      }
      if (!Array.isArray(value)) {
        throw platformPageErrors.create("DTC.CATALOG_JSON_INVALID");
      }
      return value.flatMap((item: unknown) => {
        const permalink = (item as { permalink?: unknown } | null)?.permalink;
        return typeof permalink === "string" ? [permalink] : [];
      });
    },
  };
}

async function readStoreApi(
  site: DtcSitePolicy,
  api: StoreApi,
  context: ListingScanContext,
): Promise<ListingScanOutcome> {
  const scan = catalogScan(site, "store-api");
  for (let page = 1; ; page += 1) {
    if (page > MAX_API_PAGES) {
      scan.capped = true;
      break;
    }
    const { read, record } = await readCatalog(scan, context, {
      url: api.pageUrl(page),
      label: `store-api-${page}`,
      answer: "json",
      maxBytes: MAX_API_BYTES,
    });
    const urls = api.productUrls(read.body);
    record(urls.length === 0);
    const listed = urls.map((url) => listedPage(url, site)).filter((product) => product !== null);
    addCatalogPage(scan, listed, urls.length);
    if (urls.length < api.pageSize || scan.capped) {
      break;
    }
  }
  return catalogOutcome(scan);
}

/**
 * Owner 2026-12-03 (KAN-311): an `http` site's products, from its platform's own product list where it has one
 * (Shopify products.json, WooCommerce Store API), otherwise from its sitemap. A WooCommerce store whose Store API is
 * closed or failing is listed from its sitemap. The `platform` route reads the same lists in the browser.
 */
export async function readHttpCatalog(
  site: DtcSitePolicy,
  context: ListingScanContext,
): Promise<ListingScanOutcome> {
  if (site.platform === "shopify") {
    return readStoreApi(site, shopifyApi(site, context.sourceUrl), context);
  }
  if (site.platform !== "woocommerce") {
    return readSitemapCatalog(site, context);
  }
  try {
    return await readStoreApi(site, wooApi(context.sourceUrl), context);
  } catch (error) {
    context.signal.throwIfAborted();
    if (!STORE_API_CLOSED.has(errorCodeOf(error) ?? "")) {
      throw error;
    }
    return readSitemapCatalog(site, context);
  }
}

/** The HTTP brand-scan reader of one `http` site; its own `readList` replaces page-numbered listing. */
export function dtcHttpCatalogScan(site: DtcSitePolicy): BrandScanReader {
  const unused = () => {
    throw brandScanErrors.create("BRAND_SCAN.URL");
  };
  return {
    sourceUrl: (url) => dtcBrandSourceUrl(url, [site]),
    origins: site.origins,
    answer: "xml",
    maxPages: Math.max(MAX_SITEMAPS, MAX_API_PAGES),
    maxBytes: Math.max(MAX_SITEMAP_BYTES, MAX_API_BYTES),
    pageUrl: unused,
    parsePage: unused,
    complete: (pages) => pages.length > 0,
    readList: (context) => readHttpCatalog(site, context),
  };
}
