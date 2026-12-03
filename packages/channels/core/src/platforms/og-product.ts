import type { CommerceEvidence } from "../adapter.js";
import { amount, availability } from "./commerce.js";
import { platformPageErrors } from "./errors.js";
import { identifier } from "./json.js";
import { meta } from "./open-graph.js";
import { readProductContent } from "./read-content.js";
import type { PlatformContext, PlatformProduct, StorePlatform } from "./types.js";
import { canonicalUrl, pageUrl } from "./urls.js";

/**
 * Owner 2026-12-03 (KAN-311): stores that state the product in Open Graph and `product:` meta tags rather than in
 * JSON-LD (BigCommerce; Magento, whose JSON-LD can be invalid). Each platform names how its page states the product's
 * own ID, its gallery and its description; title, address, price and stock come from the meta tags.
 */
export interface OpenGraphStore {
  platform: StorePlatform;
  productId(document: Document): string | null;
  gallery(document: Document): string[];
  /** The product's own description blocks; every one the page has is kept, in this order. */
  description: readonly string[];
  /** The platform's own original of a listed image, and the gallery's duplicates removed. */
  images?(images: readonly string[]): string[];
}

/** The page's description blocks, each once (a block inside another matched block is already in it). */
function descriptionHtml(document: Document, selectors: readonly string[]): string | null {
  const blocks: Element[] = [];
  for (const node of selectors.flatMap((selector) => [...document.querySelectorAll(selector)])) {
    if (!blocks.some((block) => block === node || block.contains(node))) {
      blocks.push(node);
    }
  }
  return blocks.length ? blocks.map((block) => block.innerHTML).join("\n") : null;
}

/** The product ID the page's own cart form posts; two different IDs are not one product's page. */
export function formProductId(document: Document, input: string): string | null {
  const ids = new Set(
    [...document.querySelectorAll(`input[name="${input}"]`)]
      .map((node) => identifier(node.getAttribute("value")))
      .filter((id) => id !== null),
  );
  if (ids.size > 1) {
    throw platformPageErrors.create("DTC.IDENTITY_UNVERIFIED");
  }
  return [...ids][0] ?? null;
}

const STOCK: Record<string, string> = {
  instock: "InStock",
  "in stock": "InStock",
  oos: "OutOfStock",
  outofstock: "OutOfStock",
  "out of stock": "OutOfStock",
  preorder: "PreOrder",
  pending: "PreOrder",
};

/** The page's own product heading: Open Graph type, title and address (canonical first). */
function heading(document: Document, context: PlatformContext) {
  const title = meta(document, "og:title");
  const ogUrl = meta(document, "og:url");
  const url = canonicalUrl(document, context.url) ?? (ogUrl ? pageUrl(ogUrl, context.url) : null);
  if (meta(document, "og:type") !== "product" || !title || !url) {
    throw platformPageErrors.create("DTC.PRODUCT_MISSING");
  }
  return { title, url };
}

function stockOf(document: Document): string | null {
  const stock = meta(document, "og:availability") ?? meta(document, "product:availability");
  return stock ? (STOCK[stock.toLowerCase()] ?? availability(stock)) : null;
}

/**
 * BigCommerce states 0 when the price depends on the chosen option (larksupply.co eggshell-calcium shows
 * "$50.00 - $265.00", 2026-12-03): a zero is not a sale price, so no price was observed.
 */
function metaCommerce(document: Document): CommerceEvidence {
  const stated = amount(meta(document, "product:price:amount"));
  const price = stated !== null && Number(stated) > 0 ? stated : null;
  return {
    codec: "public-product-commerce/1",
    sku: null,
    price,
    currency: meta(document, "product:price:currency"),
    listPrice: null,
    rating: null,
    reviewCount: null,
    availability: stockOf(document),
    context: [],
    priceStatus: price !== null ? "observed" : "not_observed",
  };
}

export function readOpenGraphProduct(
  store: OpenGraphStore,
  document: Document,
  context: PlatformContext,
): PlatformProduct {
  const { title, url } = heading(document, context);
  const productId = store.productId(document) ?? new URL(url).pathname;
  const ogImage = meta(document, "og:image");
  const content = readProductContent(
    document,
    { ...context, url, productId },
    {
      images: [...store.gallery(document), ...(ogImage ? [ogImage] : [])],
      detailsHtml: descriptionHtml(document, store.description),
    },
  );
  return {
    platform: store.platform,
    productId,
    url,
    title,
    brandRaw: meta(document, "product:brand"),
    selectedVariantId: null,
    variants: [],
    commerce: metaCommerce(document),
    ...content,
    images: store.images ? store.images(content.images) : content.images,
  };
}
