import type { CommerceEvidence } from "../adapter.js";
import { amount, availability } from "./commerce.js";
import { platformPageErrors } from "./errors.js";
import { identifier } from "./json.js";
import { readProductContent } from "./read-content.js";
import type { PlatformContext, PlatformProduct } from "./types.js";
import { canonicalUrl, pageUrl } from "./urls.js";

/**
 * Owner 2026-12-03 (KAN-311): BigCommerce product pages state the product in Open Graph and `product:` meta tags, not
 * in JSON-LD (nutrisupreme.com). Description and gallery come from the theme's own product blocks: Stencil
 * (`.productView`) and the older Blueprint theme (`#ProductDetails`, its gallery in `ZoomImageURLs`).
 */
const DESCRIPTION =
  '#ProductDescription .ProductDescriptionContainer, .productView-description [data-product-description], [itemprop="description"]';
const GALLERY_ATTRIBUTES = ["data-image-gallery-zoom-image-url", "data-zoom-image"] as const;

function meta(document: Document, name: string): string | null {
  const values = [
    ...document.querySelectorAll(`meta[property="${name}"], meta[name="${name}"]`),
  ].flatMap((node) => {
    const value = node.getAttribute("content")?.trim();
    return value ? [value] : [];
  });
  return values[0] ?? null;
}

/** Blueprint's inline gallery list: `ZoomImageURLs[0] = "https:\/\/cdn…";`, read as data, never executed. */
function zoomImageUrls(document: Document): string[] {
  const pattern = /ZoomImageURLs\[\d+\]\s*=\s*"((?:[^"\\]|\\.)*)"/g;
  return [...document.querySelectorAll("script:not([src])")].flatMap((script) =>
    [...(script.textContent ?? "").matchAll(pattern)].flatMap((match) => {
      try {
        return [JSON.parse(`"${match[1] ?? ""}"`) as string];
      } catch {
        return [];
      }
    }),
  );
}

function galleryImages(document: Document): string[] {
  const stencil = GALLERY_ATTRIBUTES.flatMap((attribute) =>
    [...document.querySelectorAll(`.productView [${attribute}]`)].flatMap((node) => {
      const value = node.getAttribute(attribute);
      return value ? [value] : [];
    }),
  );
  return [...zoomImageUrls(document), ...stencil];
}

/** The page's own product ID: Blueprint and Stencil both post it in their add-to-cart and review forms. */
function productIdOf(document: Document): string | null {
  const ids = new Set(
    [...document.querySelectorAll('input[name="product_id"]')]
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

/**
 * BigCommerce serves one upload at several sizes (`…__00198.1686271763.1280.1280.png`, `….360.450.png`); the
 * first-listed (the gallery's zoom size) is kept and its smaller copies dropped.
 */
function distinctUploads(images: readonly string[]): string[] {
  const seen = new Set<string>();
  return images.filter((image) => {
    const key = image.replace(/\.\d+\.\d+(\.[a-z0-9]+)(?:\?.*)?$/i, "$1");
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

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

function bigCommerceCommerce(document: Document): CommerceEvidence {
  const price = amount(meta(document, "product:price:amount"));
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

export function readBigCommerceProduct(
  document: Document,
  context: PlatformContext,
): PlatformProduct {
  const { title, url } = heading(document, context);
  const productId = productIdOf(document) ?? new URL(url).pathname;
  const ogImage = meta(document, "og:image");
  const content = readProductContent(
    document,
    { ...context, url, productId },
    {
      images: [...galleryImages(document), ...(ogImage ? [ogImage] : [])],
      detailsHtml: document.querySelector(DESCRIPTION)?.innerHTML ?? null,
    },
  );
  return {
    platform: "bigcommerce",
    productId,
    url,
    title,
    brandRaw: meta(document, "product:brand"),
    selectedVariantId: null,
    variants: [],
    commerce: bigCommerceCommerce(document),
    ...content,
    images: distinctUploads(content.images),
  };
}
