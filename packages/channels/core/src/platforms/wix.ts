import { readJsonLdProduct } from "./jsonld.js";
import type { PlatformContext, PlatformProduct } from "./types.js";

/**
 * Owner 2026-12-03 (KAN-311): Wix product pages state their sole Product in JSON-LD (azurelivingwell.com), but its
 * images are 500-pixel renditions (`…~mv2.png/v1/fit/w_500,h_500,q_90/file.png`); the label needs the original
 * upload, the same address without its `/v1/…` rendition.
 */
export function wixOriginalImage(url: string): string {
  return url.replace(/^(https:\/\/static\.wixstatic\.com\/media\/[^/]+)\/v1\/.*$/, "$1");
}

export function readWixProduct(document: Document, context: PlatformContext): PlatformProduct {
  const product = readJsonLdProduct(document, context);
  return {
    ...product,
    platform: "wix",
    images: [...new Set(product.images.map(wixOriginalImage))],
  };
}
