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
  /** For a sitemap of every page (Magento): the platform's own mark of a product entry. */
  productEntry?: (entry: SitemapEntry) => boolean;
}

/** One `<url>` (or `<sitemap>`) entry: its address and its `image:loc` images. */
export interface SitemapEntry {
  loc: string;
  images: string[];
}

const PRODUCT_PAGE = /\/(?:products?|product-page)\/[^/]+\/?$/;
/**
 * A child sitemap of products: Shopify sitemap_products_1.xml, Yoast/Rank Math product-sitemap2.xml, WordPress
 * wp-sitemap-posts-product-1.xml. Product category / tag / brand / attribute sitemaps (product_cat-sitemap.xml,
 * wp-sitemap-taxonomies-product_tag-1.xml) list taxonomy pages, not products (VitaBasix 2026-12-04).
 */
const PRODUCT_SITEMAP =
  /^(?!.*taxonom)[^?#]*\/[^/]*product(?!s?[-_]?(?:cat|tag|brand|attr))[^/]*\.xml(?:\?|$)/i;

/** A site's own sitemap address (from its robots.txt) wins over the platform's usual one. */
export function sitemapPlan(site: DtcSitePolicy, origin: string): SitemapPlan {
  const plan = platformSitemap(site, origin);
  return site.sitemapUrl ? { ...plan, start: site.sitemapUrl } : plan;
}

function platformSitemap(site: DtcSitePolicy, origin: string): SitemapPlan {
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
    // Magento lists categories and products together; only product entries carry catalog product images
    // (/media/catalog/product/…), and product slugs are bare (phd.com/phd-whey-protein).
    case "magento":
      return {
        start: `${origin}/sitemap.xml`,
        productSitemap: PRODUCT_SITEMAP,
        productPage: /^\/[^?#]+$/,
        productEntry: (entry) =>
          entry.images.some((image) => image.includes("/media/catalog/product/")),
      };
    // Shopify sitemap_products_1.xml, Yoast/WooCommerce product-sitemap.xml, and stores with product sitemaps.
    default:
      return {
        start: `${origin}/sitemap.xml`,
        productSitemap: PRODUCT_SITEMAP,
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
  const entries = (parent: string): SitemapEntry[] =>
    [...document.querySelectorAll(parent)].flatMap((node) => {
      const loc = text(node.querySelector(":scope > loc"));
      const images = [...node.getElementsByTagName("image:loc")].flatMap((image) => {
        const value = text(image);
        return value ? [value] : [];
      });
      return loc ? [{ loc, images }] : [];
    });
  return root === "sitemapindex"
    ? { kind: "index" as const, entries: entries("sitemap") }
    : { kind: "urls" as const, entries: entries("url") };
}

function text(node: Element | null | undefined): string | null {
  return node?.textContent?.trim() || null;
}

/** The store's own catalog page (a typed product sitemap may list /shop/ first). */
function isCatalogPage(url: URL, site: DtcSitePolicy): boolean {
  const trim = (path: string) => path.replace(/\/+$/, "");
  return !!site.catalogUrl && trim(new URL(site.catalogUrl).pathname) === trim(url.pathname);
}

/** A same-site product page in this site's product-address form; anything else is not listed. */
export function listedPage(raw: string, site: DtcSitePolicy): ListedProduct | null {
  if (!URL.canParse(raw)) {
    return null;
  }
  const url = new URL(raw);
  if (!site.origins.includes(url.origin) || url.pathname === "/" || isCatalogPage(url, site)) {
    return null;
  }
  try {
    const address = dtcProductAddress(url.href, [site]);
    return { ...address, title: null, kind: "product" };
  } catch {
    return null;
  }
}

/** A sitemap entry that is one of the site's product pages. */
export function listedProduct(
  entry: SitemapEntry,
  scope: { site: DtcSitePolicy; plan: SitemapPlan; typed: boolean },
): ListedProduct | null {
  const { plan } = scope;
  // A typed product sitemap lists only products; an untyped one is narrowed to product page addresses.
  if (
    !scope.typed &&
    !(URL.canParse(entry.loc) && plan.productPage.test(new URL(entry.loc).pathname))
  ) {
    return null;
  }
  if (plan.productEntry && !plan.productEntry(entry)) {
    return null;
  }
  return listedPage(entry.loc, scope.site);
}
