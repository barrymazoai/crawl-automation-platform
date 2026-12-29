import type { ChannelRegistry } from "@crawl-automation/channels-core";
import { AMAZON_CHANNELS } from "@crawl-automation/v3-contracts";
import type {
  ChannelProductEvidence,
  LabelCollectedProduct,
  SharedEnrichmentRecord,
  AmazonListingDate,
  AmazonSalesRank,
} from "@crawl-automation/v3-contracts";
import type { DeliveryHistory } from "../product-delivery/ports.js";
import type { MarketplaceChannel } from "./ledger.js";
import type { ListingDateWarning } from "../product-delivery/listing-date-read.js";
export type { MarketplaceChannel } from "./ledger.js";

export const MARKETPLACE_CHANNELS = [
  ...AMAZON_CHANNELS,
  "gnc",
  "swanson",
  "wholefoods",
  "costco",
] as const;
/** Inject the existing registry for retained-page parsing and declared formula families. */
export type MarketplaceChannels = Pick<ChannelRegistry, "get" | "channels">;
export interface MarketplaceHistory extends DeliveryHistory {
  codec: "v3-capture-history/1";
  observationId: string;
  owner: DeliveryHistory["owner"] & { operationId: string; brandId: string };
}
export interface MarketplaceProduct {
  channel: MarketplaceChannel;
  listingId: string;
  variantId: string | null;
  url: string;
  runId: string;
  sourceId: string;
  brand: string;
  brandId?: string;
  queueId?: string;
  /**
   * When this product's material last settled (the sweep's watermark), as PostgreSQL timestamptz text with its full
   * microsecond precision; it is written back unchanged, never through a JavaScript Date.
   */
  materialAt?: string;
  history: MarketplaceHistory | null;
  product: ChannelProductEvidence | null;
  collection: LabelCollectedProduct | null;
  enrichment: SharedEnrichmentRecord | null;
  /**
   * FormulaLookup resolved this target to the collection (formula once): the product's one formula, from the channel
   * that collected it, timed by when it was collected. Its capture page is not required (owner 2026-10-12).
   */
  linkedLabel?: {
    target: Pick<ChannelProductEvidence, "listingId" | "variantId">;
    operationId: string;
    channel: MarketplaceChannel;
    /** ISO time the formula was collected. */
    capturedAt: string;
  };
  /** Retained, selected-product structured identifiers/options, when available. */
  attributes?: Record<string, unknown>;
  /** DFA reparsed from this capture's verified original, without mutating append-only history. */
  dateFirstAvailable?: AmazonListingDate | null;
  /** Root Best Sellers Rank from the same reparse (KAN-226); absent when no original was read. */
  salesRank?: AmazonSalesRank | null;
  /** Optional DFA evidence failed; do not fall back to dates in historical metrics. */
  dateFirstAvailableWarning?: ListingDateWarning;
  problem?: string;
}
export interface MarketplaceMappingOptions {
  /** The matched BRAND company's domain, never derived from a retailer URL. */
  domain: string;
  /** Supply Smart batch ID, independent of product.runId. Labels intentionally stay run-independent. */
  runId: string;
  companyId?: string;
  /** Send `isPet`: only once the receiving Supply Smart stores it (`productSync.petFlag`). */
  petFlag?: boolean;
}
export interface MarketplaceCursor {
  listingId: string;
  variantId: string | null;
}
export interface MarketplaceReadRequest {
  channel: MarketplaceChannel;
  limit: number;
  after?: MarketplaceCursor;
  /** Only matched brands' products that are new or settled again since their last send (the automatic sweep). */
  pending?: boolean;
  /** KAN-243: only these listings (the other storefront's product a cross-market check compares with). */
  listingIds?: string[];
  /** KAN-243: brands a sync target resolves by its own domain, pending like brands with a production match. */
  matchedBrandIds?: string[];
}
export interface MarketplacePage {
  products: MarketplaceProduct[];
  /** Last scanned identity, including material failures; do not get stuck retrying a bad row. */
  after: MarketplaceCursor | null;
}
