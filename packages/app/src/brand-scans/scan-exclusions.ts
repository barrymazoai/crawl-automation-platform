import type { QueuedProduct } from "../queue/queue-model.js";
import type { BrandListing } from "./scan-listing.js";
import type { ScanExclusions } from "./scan-model.js";

/** What the scan's supplement judgement kept out of the queue, one entry per product. */
export function scanExclusions(listing: BrandListing): ScanExclusions | null {
  const variants = listing.products.filter((product) => product.excluded);
  if (variants.length === 0) {
    return null;
  }
  const items = new Map<string, ScanExclusions["items"][number]>();
  for (const product of variants) {
    if (!product.excluded || items.has(product.listingId)) {
      continue;
    }
    const url = new URL(product.url);
    url.search = "";
    items.set(product.listingId, {
      listingId: product.listingId,
      url: url.href,
      title: product.title,
      ...product.excluded,
    });
  }
  return { products: items.size, variants: variants.length, items: [...items.values()] };
}

/**
 * KAN-301 (owner 2026-11-27): a search card without a price keeps a new listing out of the queue, but a listing already
 * known is still revisited, so its page records it out of stock instead of leaving its last state in place.
 */
export function revisitKnownUnpriced(
  listing: BrandListing,
  known: readonly Pick<QueuedProduct, "listingId">[],
): BrandListing {
  const ids = new Set(known.map((product) => product.listingId));
  return {
    ...listing,
    products: listing.products.map((product) => {
      if (product.excluded?.basis !== "no-price" || !ids.has(product.listingId)) {
        return product;
      }
      const { excluded: _excluded, ...revisited } = product;
      return revisited;
    }),
  };
}
