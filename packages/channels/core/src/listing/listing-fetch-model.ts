import type { ChannelId } from "@crawl-automation/v3-contracts";
import type { ScraperApiOptions } from "@crawl-automation/platform";

/** What a listing page answers with; `xml` is a sitemap (DTC platform sitemaps, owner 2026-12-03). */
/** `text`: a site's robots.txt, read for the sitemaps it names (KAN-311). */
export type ListingAnswer = "html" | "json" | "xml" | "text";

/** One listing page to read for a scan: where it is archived (`label`) and what it answers with. */
export interface ListingPageRequest {
  scanId: string;
  channel: ChannelId;
  url: string;
  /** Unique within the scan, e.g. `page-2` or `family-GNCTotalLean`. */
  label: string;
  answer: ListingAnswer;
  origins: readonly string[];
  maxBytes: number;
  /** Bounds the paid request only; a received original is still fully archived. */
  timeoutMs?: number;
  /** Reader-required transport options, applied after configured channel defaults. */
  options?: Partial<ScraperApiOptions>;
}

/** A listing page's text and where its original bytes are archived. */
export interface ListingPageRead {
  body: string;
  archiveKey: string;
  creditCost: number | null;
  fromArchive: boolean;
  /** Original billed cost when this observation is reused. */
  originalCreditCost?: number | null;
}
