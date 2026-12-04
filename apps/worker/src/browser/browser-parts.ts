import { PostgresSiteAnalyses } from "@crawl-automation/adapters";
import { dtcAgentParts } from "./dtc-agent-parts.js";
import {
  configuredDtcSites,
  storedDtcSites,
  DtcPlatformCapture,
  DtcBrandScan,
  DtcCatalogPages,
  DtcScanRoute,
  DtcScanRelevance,
  dtcAgentErrors,
  DTC_BROWSER_POLICY,
  type DtcSitePolicy,
} from "@crawl-automation/channel-dtc";
import { PipelineCapture } from "@crawl-automation/app";
import {
  BrowserListingFetch,
  BrowserPages,
  BrowserProductCapture,
  HttpCapture,
  ListingPages,
  ProductSourcePlans,
  type BrowserCaptureResult,
  type CaptureRequest,
} from "@crawl-automation/channels-core";
import { EgoPages } from "@crawl-automation/platform";
import { captureRecords } from "../capture-records.js";
import type { CoreParts } from "../core-parts.js";
import { workerErrors } from "../errors.js";
import { requireRoleSection } from "../processes/role-settings.js";
import type { BrowserScanners } from "./browser-scanners.js";
import { buildBrowserScanners } from "./scan-wiring.js";
import { dtcModelCall, verifyDtcModelPermit } from "./dtc-model.js";

/** Product capture plus capability-selected brand scans on either browser worker. */
export interface BrowserParts {
  capture: PipelineCapture<BrowserCaptureResult>;
  scanner: BrowserScanners;
  analysis: ReturnType<typeof dtcAgentParts>["analysis"];
  /** Sets the store in the browser profile once, before the first page this process reads. */
  ensureStore(productUrl: string, signal: AbortSignal): Promise<void>;
}

function browserSettings(parts: CoreParts) {
  const settings = parts.config.browser;
  if (!settings) {
    throw workerErrors.create("WORKER.PROCESSING_SETTINGS_MISSING", {
      details: { part: "browser" },
    });
  }
  return settings;
}

function scanSettings(settings: ReturnType<typeof browserSettings>) {
  return {
    store: settings.wholefoods,
    wholefoodsScan: settings.wholefoodsScan,
    costcoStore: settings.costco,
    costcoScan: settings.costcoScan,
  };
}

export function buildBrowserParts(parts: CoreParts): BrowserParts {
  const settings = browserSettings(parts);
  const dtcSites = configuredDtcSites(settings.dtc);
  const ego = new EgoPages(settings.ego);
  const pages = new BrowserPages(ego, {
    routeId: settings.routeId,
    egressId: settings.egressId,
    channels: { dtc: DTC_BROWSER_POLICY },
  });
  const registry = parts.registry;
  const sourcePlans = browserSourcePlans(parts);
  const listing = browserListing(parts, ego);
  const dtc = dtcAgentParts(parts, dtcSites, { sourcePlans, pages: ego, listing });
  const capture = routedCapture(parts, { pages, sourcePlans, agent: dtc.product, sites: dtcSites });
  const scanner = buildBrowserScanners({
    ego,
    dtcSites,
    dtcScanner: routedDtcScanner({
      parts,
      ego,
      sites: dtcSites,
      agent: dtc.agentScanner,
      listing,
    }),
    ...scanSettings(settings),
    publication: parts.publication,
    rounds: ego,
    beforeRead: refreshStoredSites({ parts, settings, dtcSites }),
  });
  return {
    capture: new PipelineCapture<BrowserCaptureResult>({
      capture,
      ...captureRecords({ database: parts.database, log: parts.log, registry }),
    }),
    scanner,
    analysis: dtc.analysis,
    ensureStore: (url, signal) => scanner.prepare(url, signal),
  };
}

/** KAN-311 plan B: store API / sitemap reads in this browser, archived before they are parsed. */
function browserListing(parts: CoreParts, ego: EgoPages) {
  return new ListingPages({
    client: new BrowserListingFetch(ego),
    remote: parts.publication.remote,
  });
}

function routedDtcScanner(deps: {
  parts: CoreParts;
  ego: EgoPages;
  sites: readonly DtcSitePolicy[];
  agent: ReturnType<typeof dtcAgentParts>["agentScanner"];
  listing: ListingPages;
}) {
  const { parts, ego, sites, agent, listing } = deps;
  return new DtcScanRoute({
    platform: new DtcBrandScan({
      pages: new DtcCatalogPages({ browser: ego, publication: parts.publication }),
      sites,
      // KAN-311 plan B: other reader-backed stores list from their store API / sitemap in this browser.
      listing,
    }),
    agent,
    sites,
    relevance: scanRelevance(parts),
    onDecision: (decision) => parts.log.info(decision, "DTC scan routed"),
  });
}

/** The DTC scan permit holds the agent's model resource; without it the scan queues everything as before. */
function scanRelevance(parts: CoreParts) {
  const call = dtcModelCall(parts, () => dtcAgentErrors.create("DTC.AGENT_REQUIRED"));
  return new DtcScanRelevance({
    publication: parts.publication,
    model: async (input, signal) => {
      await verifyDtcModelPermit(parts);
      return call(input, signal);
    },
    onJudged: (judged) => parts.log.info(judged, "DTC scan judged"),
  });
}

/**
 * Every browser channel through the shared archive-first capture; DTC first asks its site router (owner 2026-10-20:
 * Shopify sites are read by the platform reader, the agent keeps the rest and multi-variant pages).
 */
function routedCapture(
  parts: CoreParts,
  deps: {
    pages: BrowserPages;
    sourcePlans: ProductSourcePlans;
    agent: Pick<BrowserProductCapture, "capture">;
    sites: readonly DtcSitePolicy[];
  },
) {
  const { registry, publication } = parts;
  const shared = new BrowserProductCapture({
    registry,
    http: new HttpCapture(deps.pages),
    publication,
    sourcePlans: deps.sourcePlans,
  });
  const dtc = new DtcPlatformCapture({
    ...deps,
    registry,
    publication,
    onDecision: (decision) => parts.log.info(decision, "DTC capture routed"),
  });
  return {
    capture: (request: CaptureRequest, signal: AbortSignal) =>
      (request.channel === "dtc" ? dtc : shared).capture(request, signal),
  };
}

function browserSourcePlans(parts: CoreParts) {
  return new ProductSourcePlans(parts.publication, {
    ...requireRoleSection(parts.config, "plan", "browser"),
    egressId: parts.fileTransport.egressId,
  });
}

function refreshStoredSites(input: {
  parts: CoreParts;
  settings: ReturnType<typeof browserSettings>;
  dtcSites: ReturnType<typeof configuredDtcSites>;
}) {
  return async () => {
    const stored = await new PostgresSiteAnalyses(input.parts.database).settings();
    const sites = storedDtcSites(configuredDtcSites(input.settings.dtc), stored);
    input.dtcSites.splice(0, input.dtcSites.length, ...sites);
  };
}
