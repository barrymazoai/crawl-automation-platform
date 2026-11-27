import { z } from "zod";

/**
 * Owner 2026-11-27: Server 二 has no API, so its browser workers' journal copies (`v3/dtc-html`, `v3/dtc-agent`, ~50G)
 * were never pruned and the disk filled (every DTC space `disk_low`). One worker per machine runs the same hourly
 * prune as Server 一's API (`pruneJournal`): a copy goes only once R2 holds the same key, size and MD5, a folder written
 * within `minAgeHours` stays whole. Every reader of these two prefixes reads R2, not this machine's copy.
 */
export const WorkerJournalPruneSchema = z.strictObject({
  /** Journal folders under `storage.journalRoot` to prune, named one by one (no default). */
  prefixes: z
    .array(z.string().regex(/^v3\/[a-z0-9-]+$/))
    .min(1)
    .max(20),
  /** A product folder with any write younger than this stays whole. */
  minAgeHours: z.number().int().min(1).max(720).default(2),
  /** Minutes between runs, aligned to midnight UTC (60 = every full hour). */
  intervalMinutes: z.number().int().min(5).max(1440).default(60),
  /** True only counts what would go and logs the report; nothing is removed. */
  preview: z.boolean().default(true),
});
export type WorkerJournalPrune = z.output<typeof WorkerJournalPruneSchema>;
