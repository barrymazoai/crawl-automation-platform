import { JournalPruneService } from "@crawl-automation/app";
import { pruneJournal } from "@crawl-automation/platform";
import type { CoreParts } from "./core-parts.js";

/** The hourly journal prune when this worker's config names one (see `journal-prune-settings.ts`), else null. */
export function buildJournalPrune({ config, log, r2 }: Pick<CoreParts, "config" | "log" | "r2">) {
  const settings = config.journalPrune;
  if (!settings) {
    return null;
  }
  const input = {
    root: config.storage.journalRoot,
    prefixes: settings.prefixes,
    minAgeMs: settings.minAgeHours * 3_600_000,
  };
  const now = () => new Date();
  return new JournalPruneService({
    prune: (removeFiles, signal) =>
      pruneJournal(
        { ...input, removeFiles: removeFiles && !settings.preview },
        { remote: r2.store, now },
        signal,
      ),
    log: log.child({ service: "journal-prune", preview: settings.preview }),
    intervalMs: settings.intervalMinutes * 60_000,
  });
}
