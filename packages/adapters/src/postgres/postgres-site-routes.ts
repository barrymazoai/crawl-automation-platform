import type { SiteRouteStore } from "@crawl-automation/app";
import type { Database } from "@crawl-automation/platform";
import { leaveHttpRoute } from "./site-route-settings.js";

/**
 * KAN-311 step 2B: the DTC route guard's view of a source. Its latest product attempts are counted from the moment
 * its route last changed (settings created, or the newest history row), so Reviews of an earlier route never count.
 */
export class PostgresSiteRoutes implements SiteRouteStore {
  constructor(
    private readonly database: Database,
    /** The DTC channel's settings schema; a move it refuses is never saved. */
    private readonly validate: (settings: unknown) => void,
  ) {}

  async capture(sourceId: string): Promise<string | null> {
    const rows = await this.database.query<{ capture: string | null }>(
      "SELECT settings->>'capture' AS capture FROM dtc_source_settings WHERE source_id=$1",
      [sourceId],
    );
    return rows[0]?.capture ?? null;
  }

  async recentReasons(sourceId: string, limit: number): Promise<(string | null)[]> {
    const rows = await this.database.query<{ reason: string | null }>(
      `WITH changed AS (
         SELECT greatest(s.created_at, coalesce(max(h.replaced_at), s.created_at)) AS at
         FROM dtc_source_settings s
         LEFT JOIN dtc_source_settings_history h ON h.source_id = s.source_id
         WHERE s.source_id = $1
         GROUP BY s.created_at
       )
       SELECT a.reason
       FROM queue_item i
       JOIN queue_attempt a ON a.item_id = i.item_id
       CROSS JOIN changed
       WHERE i.source_id = $1 AND i.channel = 'dtc'
         AND a.outcome <> 'running' AND a.started_at >= changed.at
       ORDER BY a.settled_at DESC
       LIMIT $2`,
      [sourceId, limit],
    );
    return rows.map((row) => row.reason);
  }

  leaveHttp(sourceId: string, reason: string): Promise<boolean> {
    return this.database.transaction((tx) =>
      leaveHttpRoute(tx, { sourceId, reason }, this.validate),
    );
  }
}
