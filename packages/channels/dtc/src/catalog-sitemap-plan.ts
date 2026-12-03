import { brandScanErrors, type ListedProduct } from "@crawl-automation/channels-core";
import { DOMParser } from "linkedom";
import { dtcProductAddress } from "./address.js";
import type { DtcSitePolicy } from "./site-policy.js";

/**
 * Owner 2026-12-03 (KAN-311): an `http` site lists its products from its own sitemap, read over HTTP through the
 * shared archive (every sitemap file archived before it is parsed). No browser, no model. Each platform names where
 * its sitemap starts and which child sitemaps hold products; nothing outside those is listed.
 */
export interface SitemapPlan {
  start: string;
  /** A child sitemap of the index that holds product pages. */
  productSitemap: RegExp;
  /** For a sitemap that is not split by type: a product page address. */
  productPage: RegExp;
}

const PRODUCT_PAGE = /\/(?:products?|product-page)\/[^/]+\/?$/;

export function sitemapPlan(site: DtcSitePolicy, origin: string): SitemapPlan {
  switch (site.platform) {
    // BigCommerce: /xmlsitemap.php is an index of typed pages (…?type=products&page=1); product slugs are bare.
    case "bigcommerce":
      return {
        start: `${origin}/xmlsitemap.php`,
        productSitemap: /[?&]type=products(?:&|$)/,
        productPage: /^\/[^/?#]+\/?$/,
      };
    // Wix: /sitemap.xml indexes /store-products-sitemap.xml (support.wix.com, "Understanding your site's sitemap").
    case "wix":
      return {
        start: `${origin}/sitemap.xml`,
        productSitemap: /\/store-products-sitemap\.xml$/,
        productPage: /^\/product-page\/[^/]+\/?$/,
      };
    // Shopify sitemap_products_1.xml, Yoast/WooCommerce product-sitemap.xml, and stores with product sitemaps.
    default:
      return {
        start: `${origin}/sitemap.xml`,
        productSitemap: /\/[^/]*products?[^/]*\.xml(?:\?|$)/i,
        productPage: PRODUCT_PAGE,
      };
  }
}

export const MAX_SITEMAPS = 20;
export const MAX_SITEMAP_BYTES = 20 * 1024 * 1024;
export const MAX_PRODUCTS = 5000;

export function sitemapDocument(body: string) {
  const document = new DOMParser().parseFromString(body, "text/xml");
  const root = document.documentElement?.localName;
  if (root !== "sitemapindex" && root !== "urlset") {
    throw brandScanErrors.create("BRAND_SCAN.NOT_XML", { details: { root: root ?? null } });
  }
  const locs = (parent: string) =>
    [...document.querySelectorAll(`${parent} > loc`)]
      .map((node) => node.textContent?.trim() ?? "")
      .filter(Boolean);
  return root === "sitemapindex"
    ? { kind: "index" as const, locs: locs("sitemap") }
    : { kind: "urls" as const, locs: locs("url") };
}

/** A same-site product page in this site's product-address form; anything else is not listed. */
export function listedProduct(
  raw: string,
  scope: { site: DtcSitePolicy; plan: SitemapPlan; typed: boolean },
): ListedProduct | null {
  if (!URL.canParse(raw)) {
    return null;
  }
  const url = new URL(raw);
  if (!scope.site.origins.includes(url.origin) || url.pathname === "/") {
    return null;
  }
  // A typed product sitemap lists only products; an untyped one is narrowed to product page addresses.
  if (!scope.typed && !scope.plan.productPage.test(url.pathname)) {
    return null;
  }
  try {
    const address = dtcProductAddress(url.href, [scope.site]);
    return { ...address, title: null, kind: "product" };
  } catch {
    return null;
  }
}
