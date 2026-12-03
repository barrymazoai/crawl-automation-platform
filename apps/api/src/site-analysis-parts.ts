import {
  PostgresSiteAnalyses,
  PostgresSiteRoutes,
  TemporalSiteAnalyses,
} from "@crawl-automation/adapters";
import { SiteAnalysisService, SiteRouteGuard } from "@crawl-automation/app";
import { DtcSiteSettingsSchema } from "@crawl-automation/channel-dtc";
import { SiteAnalysisLimitsSchema } from "@crawl-automation/v3-contracts";
import type { Database, Logger, TemporalClient } from "@crawl-automation/platform";
import type { ApiConfig } from "./config.js";
export function siteAnalysisService(parts: {
  database: Database;
  temporal: TemporalClient;
  config: ApiConfig;
  log: Logger;
}) {
  const { config } = parts;
  // KAN-311 step 2B: new HTTP-readable stores start on `http` only where DTC can be listed and captured over HTTP.
  const httpCapture =
    !!config.pipeline.channels.dtc?.captureResources?.http &&
    !!config.brandScans?.siteOrigins?.includes("dtc");
  return new SiteAnalysisService({
    store: new PostgresSiteAnalyses(parts.database, parts.log, { httpCapture }),
    gateway: new TemporalSiteAnalyses(parts.temporal.client, parts.config.brandScans?.permits.dtc),
    limits: SiteAnalysisLimitsSchema.parse(parts.config.siteAnalysis ?? {}),
    canEnqueue: !!parts.config.brandScans?.browserQueue && !!parts.config.brandScans.permits.dtc,
    validateSettings: (settings) => DtcSiteSettingsSchema.parse(settings),
  });
}

/** KAN-311 step 2B: moves `http` DTC sites that HTTP cannot read to the browser route (scans and the queue use it). */
export function siteRouteGuard(database: Database, log: Logger): SiteRouteGuard {
  const validate = (settings: unknown) => {
    DtcSiteSettingsSchema.parse(settings);
  };
  return new SiteRouteGuard({ store: new PostgresSiteRoutes(database, validate), log });
}
