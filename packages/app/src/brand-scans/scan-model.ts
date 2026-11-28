import { z } from "zod";
import { AMAZON_CHANNELS } from "@crawl-automation/v3-contracts";
import type { ListingNameResolution } from "@crawl-automation/channels-core";
import type { ScanMetrics } from "./scan-queue-metrics.js";
export { ScanMetricsSchema } from "./scan-queue-metrics.js";
import type { UnlistedReasonName } from "../listings/listing-model.js";
import { QueueChannelSchema } from "../queue/queue-model.js";

/**
 * Channels with a wired brand scan. Amazon products enter its product queue through a bridge.
 */
export const ScanChannelSchema = QueueChannelSchema.extract([
  "swanson",
  "gnc",
  ...AMAZON_CHANNELS,
  "wholefoods",
  "dtc",
  "costco",
]);
export type ScanChannel = z.infer<typeof ScanChannelSchema>;

/**
 * Scans to start: the named brand sources, or every enabled source of a channel. The request ID makes asking
 * twice start each source's scan once.
 */
export const RequestScansSchema = z
  .strictObject({
    requestId: z.uuid(),
    sourceIds: z.array(z.uuid()).min(1).max(1_000).optional(),
    channel: ScanChannelSchema.optional(),
  })
  .refine((request) => !!request.sourceIds !== !!request.channel, {
    message: "Name either the sources or a channel (all its enabled sources)",
  });
export type RequestScans = z.infer<typeof RequestScansSchema>;

export const ScanStateSchema = z.enum([
  "queued",
  "running",
  "complete",
  "partial",
  "review",
  "cancelled",
]);
export type ScanState = z.infer<typeof ScanStateSchema>;

export const ScanListQuerySchema = z.strictObject({
  sourceId: z.uuid().optional(),
  channel: ScanChannelSchema.optional(),
  state: ScanStateSchema.optional(),
  limit: z.number().int().min(1).max(1_000).default(100),
});
export type ScanListQuery = z.infer<typeof ScanListQuerySchema>;

/** A brand source a scan reads. */
export interface ScanSource {
  sourceId: string;
  brandId: string;
  brandName: string;
  channel: string;
  url: string;
  enabled: boolean;
}

/** What a finished scan found. `full` means the pages proved every product of the brand was listed. */
export interface ScanResult {
  state: Exclude<ScanState, "queued" | "running">;
  metrics?: ScanMetrics | undefined;
  cooldownRequested?: boolean | undefined;
  pages: number;
  products: number;
  families: number;
  unresolvedFamilies: number;
  statedTotal: number | null;
  full: boolean;
  /** The reader stopped at its page cap; absent on historical results. */
  capped?: boolean | undefined;
  /** Store availability explicitly reported by the browser reader; absent in old scans. */
  soldHere?: boolean | undefined;
  /** Name selected by the listing reader; absent in historical results and readers without resolution. */
  nameResolution?: ListingNameResolution | undefined;
  /** Listed products not queued by any earlier list of this source; null for scans finished before 2026-09-30. */
  newListings: number | null;
  /** Listed products an earlier list of this source already queued; null for scans finished before 2026-09-30. */
  knownListings: number | null;
  /** Known listings a full scan no longer showed; each is queued for a direct revisit. */
  missing: number;
  queued: number;
  /** Listed products judged outside supplements and not queued (owner 2026-10-28); absent before then. */
  excluded?: ScanExclusions | undefined;
  credits: number;
  code: string | null;
}

/**
 * One entry per listed product (its variants share the judgement). The product URL queued again through
 * `queue.add` brings its variants back through capture's own variant discovery.
 */
export interface ScanExclusions {
  products: number;
  variants: number;
  items: {
    listingId: string;
    url: string;
    title: string | null;
    basis: "store-category" | "model" | "no-price";
    reason: string;
    evidenceKey?: string | undefined;
  }[];
}

/**
 * What the direct revisits of a full scan's missing listings have shown so far: still on sale, unlisted (by the
 * owner's reasons), or not seen yet. Counted when asked, so it grows as the revisits run.
 */
export interface ScanRevisits {
  requested: number;
  live: number;
  unlisted: Partial<Record<UnlistedReasonName, number>>;
  pending: number;
}

/** One brand scan with the outcome of its revisits. */
export interface ScanDetail extends ScanRecord {
  revisits: ScanRevisits;
}

/** One brand scan: its source, its state and, once finished, what it found. */
export interface ScanRecord {
  scanId: string;
  requestId: string;
  source: ScanSource;
  /** The list/campaign for revisits (fixed at request time, so a rerun queues them once). */
  revisitBatchId: string;
  state: ScanState;
  result: ScanResult | null;
  requestedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  cancellationRequestedAt?: string | null;
}

export { ListingScanMetricsSchema } from "@crawl-automation/channels-core";
