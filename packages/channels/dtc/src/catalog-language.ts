import type { ListedProduct } from "@crawl-automation/channels-core";
import type { CatalogScan } from "./catalog-scan-state.js";

/** A leading language segment followed by more path: /en/product/x, /fr-ca/produit/x. */
const LANGUAGE_PREFIX = /^\/([a-z]{2})(?:[-_][a-z]{2})?\/[^/]/i;

function languageOf(product: ListedProduct): string | null {
  const match = LANGUAGE_PREFIX.exec(new URL(product.url).pathname);
  return match?.[1]?.toLowerCase() ?? null;
}

/**
 * Owner 2026-12-04 (KAN-311): a multilingual store lists each product once per language (VitaBasix: 90 products in
 * German, English, French, Spanish and Italian, with no language links in its sitemap). Only one language is kept:
 * the English pages when the store has /en/ pages, otherwise its default (unprefixed) pages. A store whose every
 * page carries a non-English language prefix is kept whole.
 */
export function keepOneLanguage(scan: CatalogScan): void {
  const languages = new Set([...scan.products.values()].map(languageOf));
  if (languages.size < 2) {
    return;
  }
  const keep = languages.has("en") ? "en" : languages.has(null) ? null : undefined;
  if (keep === undefined) {
    return;
  }
  const kept = (product: ListedProduct) => languageOf(product) === keep;
  for (const [listingId, product] of scan.products) {
    if (!kept(product)) {
      scan.products.delete(listingId);
    }
  }
  scan.pages = scan.pages.map((page) => ({ ...page, products: page.products.filter(kept) }));
}
