import { brandScanErrors, type ListedProduct } from "@crawl-automation/channels-core";
import { isAsin } from "./address.js";
import { AMAZON_US, type AmazonSite } from "./site.js";
import { textOf, type AmazonElement } from "./dom.js";

const ADVERTISEMENT = [
  '[data-component-type="s-sponsored-label-marker"]',
  ".puis-sponsored-label-text",
  '[class*="AdHolder"]',
  '[class*="ad-feedback"]',
  '[id*="ad-feedback"]',
  'a[href*="ad-feedback"]',
  'a[href*="/sspa/click"]',
  'a[href*="sponsored-ads.amazon.com"]',
].join(",");

function isAdvertisement(card: AmazonElement, site: AmazonSite): boolean {
  return (
    card.matches(ADVERTISEMENT) ||
    !!card.querySelector(ADVERTISEMENT) ||
    site.words.sponsored.test(textOf(card))
  );
}

/** Direct result cards only: nested carousels and recommendations are not the brand's listing. */
export function amazonOrganicCards(
  grid: AmazonElement,
  site: AmazonSite = AMAZON_US,
): AmazonElement[] {
  return [...grid.children].filter(
    (card) =>
      card.matches('div[data-component-type="s-search-result"][data-asin]') &&
      !!card.getAttribute("data-asin") &&
      !isAdvertisement(card, site),
  );
}

/**
 * KAN-301 (owner 2026-11-27): whether a search card shows a price to pay. A card without one (Amazon's "Currently
 * unavailable", "No featured offers available") offers nothing to collect; a struck-through list price alone is none.
 */
export function amazonCardPriced(card: AmazonElement): boolean {
  return [...card.querySelectorAll(".a-price")].some(
    (price) =>
      !/(?:^|\s)a-text-price(?:\s|$)/.test(price.getAttribute("class") ?? "") &&
      /\d/.test(textOf(price)),
  );
}

export function amazonCardProduct(
  card: AmazonElement,
  site: AmazonSite = AMAZON_US,
): ListedProduct {
  const listingId = card.getAttribute("data-asin") ?? "";
  if (!isAsin(listingId)) {
    throw brandScanErrors.create("BRAND_SCAN.TILE_IDENTITY");
  }
  const heading =
    card.querySelector('a[href*="/dp/"] h2, h2 a[href*="/dp/"]') ??
    card.querySelector("h2[aria-label], h2");
  return {
    listingId,
    url: `${site.origin}/dp/${listingId}`,
    variantId: null,
    title: textOf(heading).slice(0, 500) || null,
    kind: "product",
  };
}
