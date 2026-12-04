import type { ListingPage, ListedProduct } from "@crawl-automation/channels-core";
import type { DtcBrandEvidence } from "./brand-evidence.js";
import type { DtcBrandSource } from "./brand-source.js";

export interface DtcListedProduct extends ListedProduct {
  productId?: string;
  brand: string;
  seller: string;
  brandBasis: "page" | "source";
  brandEvidence: DtcBrandEvidence;
  /** The store's own filing, for the scan's supplement judgement; absent where the scan cannot read it. */
  productTitle?: string;
  productType?: string | null;
  tags?: string[];
}

export interface DtcListingPage extends ListingPage {
  products: DtcListedProduct[];
}

export interface DtcBrandScanResult {
  sourceUrl: string;
  source: DtcBrandSource;
  pages: DtcListingPage[];
  complete: boolean;
  soldHere: boolean;
  archiveKeys: string[];
  stopped: "end" | "scroll_limit" | "page_limit";
}
