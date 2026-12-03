import type { CommerceEvidence } from "../adapter.js";
import { platformPageErrors } from "./errors.js";
import { meta } from "./open-graph.js";
import { readProductContent } from "./read-content.js";
import type { PlatformContext, PlatformProduct } from "./types.js";
import { canonicalUrl, pageUrl } from "./urls.js";

/**
 * Owner 2026-12-03 (KAN-311): a WooCommerce theme may drop the product's JSON-LD (vousvitamin.com, Elementor). The
 * product is then read from WooCommerce's own single-product template: the product's wrapper, `.product_title`,
 * its price and stock markup, the product gallery and the description tab. Only the page's own product is read.
 */
const PRICE = ".price ins .woocommerce-Price-amount, .price .woocommerce-Price-amount";
/** The description tab first; a product without one keeps its short description. */
const DESCRIPTIONS = [
  "#tab-description",
  ".woocommerce-Tabs-panel--description",
  ".woocommerce-product-details__short-description",
];

function text(node: Element | null | undefined): string | null {
  const value = node?.textContent?.replace(/\s+/g, " ").trim();
  return value ? value : null;
}

/** "$1,234.50" -> "1234.50"; anything else is not observed. */
function priceText(node: Element | null): string | null {
  const value = text(node)
    ?.replace(/[^0-9.,]/g, "")
    .replace(/,/g, "");
  return value && /^\d+(?:\.\d+)?$/.test(value) ? value : null;
}

function stock(root: Element): string | null {
  if (root.querySelector(".stock.out-of-stock") || root.classList.contains("outofstock")) {
    return "OutOfStock";
  }
  if (root.querySelector(".stock.in-stock") || root.classList.contains("instock")) {
    return "InStock";
  }
  return null;
}

function galleryImages(root: Element): string[] {
  return [
    ...root.querySelectorAll(
      ".woocommerce-product-gallery__image a[href], .woocommerce-product-gallery__image img[data-large_image]",
    ),
  ].flatMap((node) => {
    const value = node.getAttribute("href") ?? node.getAttribute("data-large_image");
    return value ? [value] : [];
  });
}

function templateCommerce(root: Element): CommerceEvidence {
  const price = priceText(root.querySelector(PRICE));
  return {
    codec: "public-product-commerce/1",
    sku: text(root.querySelector(".sku")),
    price,
    currency: null,
    listPrice: null,
    rating: null,
    reviewCount: null,
    availability: stock(root),
    context: [],
    priceStatus: price !== null ? "observed" : "not_observed",
  };
}

/** The page's own product wrapper, its title and its address; a page without them is not read. */
function templateHeading(
  document: Document,
  context: PlatformContext,
  productId: string | undefined,
) {
  // The default template's `#product-<id>`; an Elementor template keeps WooCommerce's `post-<id> type-product` classes.
  const root = productId
    ? document.querySelector(`#product-${productId}, .type-product.post-${productId}`)
    : null;
  const title = text(root?.querySelector(".product_title"));
  const ogUrl = meta(document, "og:url");
  const url = canonicalUrl(document, context.url) ?? (ogUrl ? pageUrl(ogUrl, context.url) : null);
  if (!root || !title || !url) {
    throw platformPageErrors.create("DTC.PRODUCT_MISSING");
  }
  return { root, title, url };
}

/** The WooCommerce template's product, for a page without JSON-LD; `productId` is the page's add-to-cart ID. */
export function readWooCommerceTemplate(
  document: Document,
  context: PlatformContext,
  productId: string | undefined,
): Omit<PlatformProduct, "platform" | "variants" | "selectedVariantId"> {
  const { root, title, url } = templateHeading(document, context, productId);
  if (!productId) {
    throw platformPageErrors.create("DTC.PRODUCT_MISSING");
  }
  return {
    productId,
    url,
    title,
    brandRaw: null,
    commerce: templateCommerce(root),
    ...readProductContent(
      document,
      { ...context, url, productId },
      {
        images: galleryImages(root),
        detailsHtml:
          DESCRIPTIONS.map((selector) => root.querySelector(selector)).find(Boolean)?.innerHTML ??
          null,
      },
    ),
  };
}
