/** A fetched page's text (the same shape as a product page; kept here so this file needs nothing from the adapter). */
export interface ListingPageContent {
  url: string;
  html: string;
  capturedAt: string;
}

/** One product a brand listing shows: a product page, or a family whose members are on its own page. */
export interface ListedProduct {
  url: string;
  listingId: string;
  variantId: string | null;
  title: string | null;
  kind: "product" | "family";
  /** Judged outside supplements by the scan: still listed (never "missing"), but not queued. */
  excluded?: ListingExclusion;
}

/**
 * Owner 2026-10-28: a store's apparel, equipment and gift cards are judged before they are queued (DMoose: 923 of
 * 1,027 scanned variants), from the store's own filing or one model call per scan.
 */
export interface ListingExclusion {
  /** KAN-301: "no-price", a search card without a price to pay (a product without a price is not collected). */
  basis: "store-category" | "model" | "no-price";
  reason: string;
  evidenceKey?: string;
}

/** What one listing page shows. */
export interface ListingPage {
  /** Present when the reader can establish whether the store sells this brand. */
  soldHere?: boolean;
  products: ListedProduct[];
  /** Product tiles on this page (promotion tiles are not products). */
  cards: number;
  /** Stable card identities, separate from products when a card includes variations. */
  cardIds?: string[];
  /** Page position retained by readers that prove a consecutive pagination chain. */
  pageNumber?: number;
  nextPage: number | null;
  /** The brand total the page states, when it states one. */
  statedTotal: number | null;
}

/** The name selected for a listing and whether resolving it required the fallback. */
export interface ListingNameResolution {
  brandName: string;
  usedFallback: boolean;
}

export interface ResolvedListing {
  sourceUrl: string;
  /** A successful lookup can supply page 1 without another request. */
  firstPage?: ListingPage;
  nameResolution?: ListingNameResolution;
}

/** A channel chooses each next request from retained evidence; labels must be unique per scan. */
export interface ListingResolveRequest {
  request: { url: string; label: string; answer: "html" | "json"; maxBytes: number };
  parsePage(page: { body: string; url: string }): ListingResolveStep;
}

export type ListingResolveStep = ListingResolveRequest | ResolvedListing;
