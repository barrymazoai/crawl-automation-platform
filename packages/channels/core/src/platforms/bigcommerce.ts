import { formProductId, readOpenGraphProduct, type OpenGraphStore } from "./og-product.js";
import type { PlatformContext, PlatformProduct } from "./types.js";

/**
 * Owner 2026-12-03 (KAN-311): BigCommerce product pages state the product in Open Graph and `product:` meta tags, not
 * in JSON-LD (nutrisupreme.com). Description and gallery come from the theme's own product blocks: Stencil
 * (`.productView`) and the older Blueprint theme (`#ProductDetails`, its gallery in `ZoomImageURLs`).
 */
const DESCRIPTION = [
  "#ProductDescription .ProductDescriptionContainer, .productView-description [data-product-description]",
];
const GALLERY_ATTRIBUTES = ["data-image-gallery-zoom-image-url", "data-zoom-image"] as const;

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

const BIGCOMMERCE: OpenGraphStore = {
  platform: "bigcommerce",
  // Blueprint and Stencil both post the product's ID in their add-to-cart and review forms.
  productId: (document) => formProductId(document, "product_id"),
  gallery: galleryImages,
  description: DESCRIPTION,
  images: distinctUploads,
};

export function readBigCommerceProduct(
  document: Document,
  context: PlatformContext,
): PlatformProduct {
  return readOpenGraphProduct(BIGCOMMERCE, document, context);
}
