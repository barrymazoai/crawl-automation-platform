import { dtcBrandSourceUrl, type DtcSitePolicy } from "@crawl-automation/channel-dtc";
import { channelRegistry, persistedRegistry } from "./resources/channel-registry.js";
import {
  PostgresBrandScans,
  PostgresDtcScanQueue,
  PostgresBrandSourceImport,
  TemporalBrowserScans,
  TemporalBrandListings,
} from "@crawl-automation/adapters";
import {
  BrandScanRunner,
  type BrandScanRunnerDeps,
  BrandScanService,
  AmazonBrandScanQueue,
  BrandSourceImport,
  type BrowserBrandScanners,
  type BrowserBrandScanner,
  type ListingStateService,
  type QueueService,
} from "@crawl-automation/app";
import { BROWSER_SCAN_PERMITS } from "./browser-scan-permit-settings.js";
import { wholeFoodsSourceFromAmazon } from "./whole-foods-source-derivation.js";
import { amazonSourceFromAmazon, amazonSourceLookup } from "./amazon-source-derivation.js";
import { AMAZON_SITES, type AmazonSite } from "@crawl-automation/channel-amazon";
import { FOREIGN_AMAZON_CHANNELS, type ForeignAmazonChannel } from "@crawl-automation/v3-contracts";
import { adapterBrowserScanners } from "./browser-scan-gateways.js";
import { createListingPages, type ListingPages } from "@crawl-automation/channels-core";
import {
  type TemporalClient,
  type Database,
  type Logger,
  type ObjectStore,
} from "@crawl-automation/platform";
import { createR2Objects } from "@crawl-automation/platform";
import type { BrandScanSettings } from "./brand-scan-config.js";
import { siteRouteGuard } from "./site-analysis-parts.js";

/** Browser sources run in Ego on the browser worker; HTTP sources never call these gateways. */
export function browserScanners(
  settings: BrandScanSettings,
  temporal: TemporalClient,
  dtcSites: readonly DtcSitePolicy[],
): BrowserBrandScanners & { dtc?: BrowserBrandScanner } {
  if (!settings.browserQueue) {
    return {};
  }
  const scans = new TemporalBrowserScans(temporal.client, settings.browserQueue, settings.permits);
  return {
    dtc: {
      sourceUrl: (url) => dtcBrandSourceUrl(url, dtcSites),
      scan: (request, signal) => scans.scan({ channel: "dtc", ...request }, signal),
    },
    ...adapterBrowserScanners(
      channelRegistry(dtcSites, settings.swanson, settings.wholefoods),
      scans,
    ),
  };
}

export interface BrandScanParts {
  brandScans: BrandScanService;
  brandSources: BrandSourceImport;
  /** Null without scan settings: nothing is scanned by this process. */
  runner: BrandScanRunner | null;
}

interface BrandScanDependencies {
  database: Database;
  queue: QueueService;
  listingStates: ListingStateService;
  settings: BrandScanSettings | undefined;
  dtcSites?: readonly DtcSitePolicy[];
  temporal: TemporalClient;
  log: Logger;
  evidenceObjects?: Pick<ObjectStore, "read"> | undefined;
}

/**
 * Brand scans and brand-source import. Scans run in the API process like the queue dispatcher; without their
 * settings, scan requests are refused (BRAND_SCAN.NOT_CONFIGURED) and no runner starts.
 */
export function brandScanParts(parts: BrandScanDependencies): BrandScanParts {
  const { database, settings, log } = parts;
  const dtcSites = parts.dtcSites ?? [];
  const registry = persistedRegistry(
    database,
    dtcSites,
    channelRegistry(dtcSites, settings?.swanson, settings?.wholefoods),
  );
  const store = new PostgresBrandScans(database);
  const pages = settings ? scanPages(settings) : null;
  const browsers = settings ? browserScanners(settings, parts.temporal, dtcSites) : {};
  bindDtcBrowser(browsers, registry);
  const brandSources = sourceImports({ database, registry, browsers, log, store, pages });
  const brandScans = new BrandScanService({
    store,
    ...{ registry, browsers, log },
    enabled: !!settings,
    objects: parts.evidenceObjects,
    dtcQueue: new PostgresDtcScanQueue(database),
  });
  if (!settings || !pages) {
    return { brandScans, brandSources, runner: null };
  }
  const amazonQueue = new AmazonBrandScanQueue({
    queue: parts.queue,
    knownListings: (scan) => store.knownListings(scan.source, scan.scanId),
  });
  const deps: BrandScanRunnerDeps = {
    ...{ registry, pages, browsers },
    channels: settings.channels,
    store,
    queue: { add: (input) => parts.queue.addScanDiscovery(input) },
    listings: parts.listingStates,
    log,
    amazonQueue,
    gatedListings: gatedListings(settings, parts.temporal),
    routes: siteRouteGuard(database, log),
  };
  return { brandScans, brandSources, runner: new BrandScanRunner(deps, settings.runner) };
}

function scanPages(settings: BrandScanSettings): ListingPages {
  return createListingPages(settings, createR2Objects(settings.r2, settings.r2Credentials).store);
}

function gatedListings(settings: BrandScanSettings, temporal: TemporalClient) {
  return Object.fromEntries(
    Object.entries(settings.permits)
      .filter(([channel]) =>
        channel === "wholefoods"
          ? settings.wholefoods.brandScanMode === "http"
          : !(channel in BROWSER_SCAN_PERMITS),
      )
      .map(([channel, permit]) => [channel, new TemporalBrandListings(temporal.client, permit)]),
  );
}

/** Brand lookups in flight at once: 100 brands take a few minutes, well under ScraperAPI's concurrency. */
const AMAZON_LOOKUPS_AT_ONCE = 5;

function sourceImports(parts: {
  database: Database;
  registry: ReturnType<typeof channelRegistry>;
  browsers: BrowserBrandScanners;
  log: Logger;
  store: PostgresBrandScans;
  pages: ListingPages | null;
}) {
  const { database, registry, browsers, log, store, pages } = parts;
  const sourceStore = new PostgresBrandSourceImport(database);
  return new BrandSourceImport({
    store: sourceStore,
    derived: {
      sources: store,
      store: sourceStore,
      channel: "wholefoods",
      derive: wholeFoodsSourceFromAmazon,
    },
    derivedAmazon: byStorefront((site) => ({
      sources: store,
      store: sourceStore,
      channel: site.channel,
      derive: amazonSourceFromAmazon(site),
    })),
    ...(pages && {
      lookedUpAmazon: byStorefront((site) => ({
        sources: store,
        store: sourceStore,
        channel: site.channel,
        concurrency: AMAZON_LOOKUPS_AT_ONCE,
        lookup: amazonSourceLookup(pages, site),
        log,
      })),
    }),
    registry,
    browsers,
    log,
  });
}

/** One entry per Amazon storefront other than amazon.com (KAN-243). */
function byStorefront<T>(entry: (site: AmazonSite) => T) {
  return Object.fromEntries(
    FOREIGN_AMAZON_CHANNELS.map((channel) => [channel, entry(AMAZON_SITES[channel])]),
  ) as Record<ForeignAmazonChannel, T>;
}

function bindDtcBrowser(
  browsers: BrowserBrandScanners,
  registry: ReturnType<typeof channelRegistry>,
) {
  if (browsers.dtc) {
    browsers.dtc.sourceUrl = (url) => {
      registry.forBrandSource("dtc", url).scanCapture?.(url);
      return url;
    };
  }
}
