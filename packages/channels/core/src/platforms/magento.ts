import { object, parsePageJson, records, string } from "./json.js";
import { formProductId, readOpenGraphProduct, type OpenGraphStore } from "./og-product.js";
import type { PlatformContext, PlatformProduct } from "./types.js";

/**
 * Owner 2026-12-03 (KAN-311): Magento 2 states the product in Open Graph and `product:` meta tags (phd.com; its
 * JSON-LD there is invalid JSON). The gallery is the page's own `mage/gallery/gallery` configuration, the product ID
 * the one its add-to-cart form posts, the description its detail blocks.
 */
const DESCRIPTION = [
  // Luma's details tabs, or a theme's own description and overview attributes.
  ".product.info.detailed",
  ".product.attribute.description .value",
  ".product.attribute.overview .value",
  // A theme's Magento accordion widget in the main column (phd.com: Nutritional Information, Ingredients).
  `.column.main [data-mage-init*='"accordion"']`,
];

/** The `mage/gallery/gallery` images of the page's `text/x-magento-init` configuration, read as data. */
function galleryImages(document: Document): string[] {
  return [...document.querySelectorAll('script[type="text/x-magento-init"]')].flatMap((script) => {
    const text = script.textContent ?? "";
    if (!text.includes("mage/gallery/gallery")) {
      return [];
    }
    return Object.values(object(parsePageJson(text)) ?? {}).flatMap((widgets) =>
      records(object(object(widgets)?.["mage/gallery/gallery"])?.data).flatMap((item) => {
        const full = string(item.full) ?? string(item.img);
        return full && (item.type ?? "image") === "image" ? [full] : [];
      }),
    );
  });
}

/** A catalog image's resizing parameters (`?optimize=medium&fit=bounds…`) removed: the uploaded original. */
export function magentoOriginalImage(url: string): string {
  if (!URL.canParse(url)) {
    return url;
  }
  const image = new URL(url);
  if (!image.pathname.includes("/media/catalog/product/")) {
    return url;
  }
  image.search = "";
  return image.href;
}

const MAGENTO: OpenGraphStore = {
  platform: "magento",
  productId: (document) => formProductId(document, "product"),
  gallery: galleryImages,
  description: DESCRIPTION,
  images: (images) => [...new Set(images.map(magentoOriginalImage))],
};

export function readMagentoProduct(document: Document, context: PlatformContext): PlatformProduct {
  return readOpenGraphProduct(MAGENTO, document, context);
}
