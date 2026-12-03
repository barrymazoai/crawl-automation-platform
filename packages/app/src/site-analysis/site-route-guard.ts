import type { Logger } from "@crawl-automation/platform";

/** Product Review codes that mean the site (or ScraperAPI) refused the HTTP request, not that the product is wrong. */
export const HTTP_REFUSED_CODES: ReadonlySet<string> = new Set([
  "CAPTURE.ACCESS_CHALLENGE",
  "SOURCE.ACCESS_CHALLENGE",
  "SCRAPERAPI.PROVIDER_FAILURE",
]);

/** HTTP listing failures the browser route can get past: refused, verification, nothing where the platform lists. */
export const HTTP_LISTING_FAILURES: ReadonlySet<string> = new Set([
  ...HTTP_REFUSED_CODES,
  "BRAND_SCAN.ACCESS_CHALLENGE",
  "BRAND_SCAN.HTTP_STATUS",
  "BRAND_SCAN.NOT_FOUND",
  "BRAND_SCAN.NOT_XML",
  "BRAND_SCAN.NOT_JSON",
  "BRAND_SCAN.CATALOG_EMPTY",
]);

/** The latest settled products of a site the refusal ratio looks at, and how many refused ones move it. */
export const ROUTE_WINDOW = 20;
export const ROUTE_REFUSED_LIMIT = 10;

export interface SiteRouteStore {
  /** The source's current DTC capture route; null when it has no stored DTC settings or no explicit route. */
  capture(sourceId: string): Promise<string | null>;
  /** Reasons of the source's latest settled product attempts since its route last changed, newest first. */
  recentReasons(sourceId: string, limit: number): Promise<(string | null)[]>;
  /** Moves an `http` source to Ego `platform` capture, keeping its old settings; false when it is not on `http`. */
  leaveHttp(sourceId: string, reason: string): Promise<boolean>;
}

/**
 * Owner 2026-12-03 (KAN-311 step 2B): an `http` DTC site that HTTP cannot read moves, as a whole site, to the Ego
 * `platform` route (the same platform reader, with the agent behind it): at once when its HTTP listing fails, or once
 * half of its latest products were refused. Each move is logged and kept in the settings history; nothing is moved
 * back automatically, and the refused products stay Reviews with their own codes.
 */
export class SiteRouteGuard {
  constructor(private readonly deps: { store: SiteRouteStore; log: Pick<Logger, "warn"> }) {}

  /** After a DTC source's listing failed: true when it was an `http` listing that moved to the browser. */
  async afterListingFailure(sourceId: string, code: string): Promise<boolean> {
    if (!HTTP_LISTING_FAILURES.has(code)) {
      return false;
    }
    const moved = await this.deps.store.leaveHttp(sourceId, `auto: HTTP listing failed (${code})`);
    if (moved) {
      this.deps.log.warn({ sourceId, code }, "DTC site moved from HTTP to browser capture");
    }
    return moved;
  }

  /** After a DTC product Review: once half the site's latest products were refused over HTTP, the site moves. */
  async afterProductReview(sourceId: string, reason: string | null): Promise<void> {
    if (!reason || !HTTP_REFUSED_CODES.has(reason)) {
      return;
    }
    const { store, log } = this.deps;
    if ((await store.capture(sourceId)) !== "http") {
      return;
    }
    const recent = await store.recentReasons(sourceId, ROUTE_WINDOW);
    const refused = recent.filter((code) => code !== null && HTTP_REFUSED_CODES.has(code)).length;
    if (refused < ROUTE_REFUSED_LIMIT) {
      return;
    }
    const why = `auto: ${refused} of the latest ${recent.length} products refused over HTTP`;
    if (await store.leaveHttp(sourceId, why)) {
      log.warn(
        { sourceId, refused, recent: recent.length },
        "DTC site moved from HTTP to browser capture",
      );
    }
  }
}
