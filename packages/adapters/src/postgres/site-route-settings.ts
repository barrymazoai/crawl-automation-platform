import { isDeepStrictEqual } from "node:util";
import type { Queryable } from "@crawl-automation/platform";
import { siteAnalysisErrors } from "@crawl-automation/app";

function routeSettings(
  previous: Record<string, unknown>,
  input: { platform: string; capture: string; sitemapUrl?: string | undefined },
) {
  return {
    ...previous,
    platform: input.platform,
    capture: input.capture,
    ...(input.sitemapUrl ? { sitemapUrl: input.sitemapUrl } : {}),
  };
}

type RouteRow = { sourceId: string; analysisId: string; previous: Record<string, unknown> };

/** The old settings go to the history (replaced by the same analysis, with the reason), then the row changes. */
async function replaceRoute(
  tx: Queryable,
  row: RouteRow,
  change: { settings: Record<string, unknown>; reason: string },
) {
  await tx.query(
    `INSERT INTO dtc_source_settings_history
      (source_id,analysis_id,settings,replaced_by_analysis_id,reason)
     VALUES ($1,$2,$3::jsonb,$2,$4)`,
    [row.sourceId, row.analysisId, JSON.stringify(row.previous), change.reason],
  );
  await tx.query("UPDATE dtc_source_settings SET settings=$2::jsonb WHERE source_id=$1", [
    row.sourceId,
    JSON.stringify(change.settings),
  ]);
}

async function lockedRoute(tx: Queryable, sourceId: string): Promise<RouteRow | null> {
  const rows = await tx.query<{ settings: Record<string, unknown>; analysis_id: string }>(
    "SELECT settings, analysis_id FROM dtc_source_settings WHERE source_id=$1 FOR UPDATE",
    [sourceId],
  );
  const row = rows[0];
  return row ? { sourceId, analysisId: row.analysis_id, previous: row.settings } : null;
}

/**
 * Owner 2026-12-03 (KAN-311): one source's capture route and reader platform, changed in place. The old settings go
 * to the history (replaced by the same analysis, reason "route change"); unchanged settings are not rewritten.
 */
export async function setSourceRoute(
  tx: Queryable,
  input: { sourceId: string; platform: string; capture: string; sitemapUrl?: string | undefined },
  validate: (settings: unknown) => void,
) {
  const row = await lockedRoute(tx, input.sourceId);
  if (!row) {
    throw siteAnalysisErrors.create("SITE_ANALYSIS.SOURCE_NOT_FOUND", {
      details: { sourceId: input.sourceId },
    });
  }
  const { previous } = row;
  const settings = routeSettings(previous, input);
  validate(settings);
  if (isDeepStrictEqual(previous, settings)) {
    return { sourceId: input.sourceId, changed: false, previous, settings };
  }
  await replaceRoute(tx, row, {
    settings,
    reason: `route change: ${input.platform}/${input.capture}`,
  });
  return { sourceId: input.sourceId, changed: true, previous, settings };
}

/**
 * KAN-311 step 2B: an `http` source moves to Ego `platform` capture (same platform reader, agent fallback); false
 * when it is no longer on `http` (already moved, or changed by the owner meanwhile).
 */
export async function leaveHttpRoute(
  tx: Queryable,
  input: { sourceId: string; reason: string },
  validate: (settings: unknown) => void,
): Promise<boolean> {
  const row = await lockedRoute(tx, input.sourceId);
  if (row?.previous["capture"] !== "http") {
    return false;
  }
  const settings = { ...row.previous, capture: "platform" };
  validate(settings);
  await replaceRoute(tx, row, { settings, reason: input.reason });
  return true;
}
