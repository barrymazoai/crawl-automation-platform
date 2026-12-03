import { amount, availability } from "./commerce.js";
import { identifier, object, parsePageJson, records, string } from "./json.js";
import { jsonLdProducts, readJsonLdProduct } from "./jsonld.js";
import { readWooCommerceTemplate } from "./woocommerce-template.js";
import { selectedOrRequestedVariant } from "./selected-variant.js";
import { platformPageErrors } from "./errors.js";
import type { PlatformContext, PlatformProduct, PlatformVariant } from "./types.js";
import { variantUrl } from "./urls.js";

function variationAddress(url: string, variant: Record<string, unknown>, id: string): string {
  const address = new URL(variantUrl(url, "variation_id", id));
  for (const [key, value] of Object.entries(object(variant.attributes) ?? {})) {
    if (key.startsWith("attribute_") && typeof value === "string" && value) {
      address.searchParams.set(key, value);
    }
  }
  return address.href;
}

function wooVariants(form: Element, url: string): PlatformVariant[] {
  const raw = form.getAttribute("data-product_variations");
  if (!raw || raw === "false") {
    throw platformPageErrors.create("DTC.IDENTITY_UNVERIFIED");
  }
  return records(parsePageJson(raw)).map((variant) => {
    const id = identifier(variant.variation_id);
    if (!id) {
      throw platformPageErrors.create("DTC.IDENTITY_UNVERIFIED");
    }
    return {
      id,
      title:
        Object.values(object(variant.attributes) ?? {})
          .map(String)
          .join(" / ") || null,
      url: variationAddress(url, variant, id),
      price: amount(variant.display_price),
      availability: availability(variant.is_in_stock),
      image: string(object(variant.image)?.src),
    };
  });
}

function wooProductId(document: Document, form: Element | null): string | undefined {
  return (
    form?.getAttribute("data-product_id") ??
    document.querySelector('[name="add-to-cart"]')?.getAttribute("value") ??
    undefined
  );
}

/**
 * WordPress serves one upload at several sizes (`…-500x551.jpg`) and as WebP copies (`….jpg.webp`). Each upload is
 * listed once, at its first position, as its full-size file when the page names it (else its first copy).
 */
function distinctUploads(images: readonly string[]): string[] {
  const uploads = new Map<string, string>();
  for (const image of images) {
    const path = image.replace(/\?.*$/, "");
    const original = path
      .replace(/(\.(?:jpe?g|png|gif))\.webp$/i, "$1")
      .replace(/-\d+x\d+(\.[a-z0-9]+)$/i, "$1");
    // WordPress keeps a large upload as `…-scaled.jpg`, its sizes named from the unscaled name.
    const key = original.replace(/-scaled(\.[a-z0-9]+)$/i, "$1");
    if (!uploads.has(key) || path === original) {
      uploads.set(key, image);
    }
  }
  return [...uploads.values()];
}

export function readWooCommerceProduct(
  document: Document,
  context: PlatformContext,
): PlatformProduct {
  const form = document.querySelector("form.variations_form");
  const observedId = wooProductId(document, form);
  // A theme without the product's JSON-LD is read from WooCommerce's own template (KAN-311).
  const product = jsonLdProducts(document).length
    ? readJsonLdProduct(document, context, observedId)
    : readWooCommerceTemplate(document, context, observedId);
  const productId = observedId ?? product.productId;
  const variants = form ? wooVariants(form, product.url) : [];
  // A variable product's base address selects no variation: it stays the base product and its variations become
  // their own tasks (`?variation_id=`), as every DTC platform does since step 2 (owner 2026-10-21; KAN-311).
  const selected = selectedOrRequestedVariant(document, variants, { url: context.url, root: form });
  const variant = variants.find((entry) => entry.id === selected);
  return {
    ...product,
    platform: "woocommerce",
    productId,
    variants,
    selectedVariantId: selected,
    images: distinctUploads(product.images),
    commerce: variant
      ? {
          ...product.commerce,
          price: variant.price,
          availability: variant.availability,
          priceStatus: variant.price === null ? "not_observed" : "observed",
        }
      : variants.length > 1
        ? { ...product.commerce, price: null, priceStatus: "not_observed" }
        : product.commerce,
  };
}
