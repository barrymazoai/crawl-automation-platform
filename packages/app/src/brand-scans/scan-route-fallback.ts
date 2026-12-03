import { errorCodeOf } from "@crawl-automation/platform";
import type { SiteRouteGuard } from "../site-analysis/site-route-guard.js";
import type { BrandScanStore } from "./ports.js";
import { checkScanCancellation } from "./scan-cancellation.js";
import { readListing, type ScanReaders } from "./scan-listing.js";
import type { BrandListing } from "./scan-listing-model.js";
import type { ScanChannel, ScanRecord } from "./scan-model.js";
import type { GatedBrandListing } from "./scan-permits.js";

type Leave = (code: string | null | undefined) => Promise<boolean>;

/**
 * KAN-311 step 2B: a DTC `http` listing that fails (or finds nothing) moves its site to the browser route once, and
 * the same scan reads it again there; the first failure stays in the log and the settings history.
 */
export async function readWithRouteFallback(
  read: () => Promise<BrandListing>,
  leave: Leave,
): Promise<BrandListing> {
  let listing: BrandListing;
  try {
    listing = await read();
  } catch (error) {
    if (await leave(errorCodeOf(error))) {
      return read();
    }
    throw error;
  }
  return listing.products.length === 0 && (await leave(listing.code)) ? read() : listing;
}

/** Only a DTC scan that is still wanted moves; the guard decides whether its code and route allow it. */
export function dtcRouteLeaver(
  deps: {
    routes?: Pick<SiteRouteGuard, "afterListingFailure"> | undefined;
    store: Pick<BrandScanStore, "isCancellationRequested">;
  },
  scan: ScanRecord,
  signal: AbortSignal,
): Leave {
  return async (code) => {
    if (!deps.routes || !code || signal.aborted || scan.source.channel !== "dtc") {
      return false;
    }
    if (await deps.store.isCancellationRequested(scan.scanId)) {
      return false;
    }
    return deps.routes.afterListingFailure(scan.source.sourceId, code);
  };
}

/** What a scan's listing read needs: the readers, the permit-gated channels and the DTC route guard. */
export type ScanListingDeps = ScanReaders & {
  gatedListings?: Partial<Record<ScanChannel, GatedBrandListing>> | undefined;
  routes?: Pick<SiteRouteGuard, "afterListingFailure"> | undefined;
  store: BrandScanStore;
};

/** The scan's listing over its source's current route; a failed DTC `http` listing is read again in the browser. */
export function readScanListing(
  deps: ScanListingDeps,
  scan: ScanRecord,
  signal: AbortSignal,
): Promise<BrandListing> {
  const once = () => {
    const gated = deps.gatedListings?.[scan.source.channel as ScanChannel];
    const readers = {
      ...deps,
      checkpoint: (scanId: string) => checkScanCancellation(deps.store, scanId),
    };
    return gated ? gated.read(scan, signal) : readListing(readers, scan, signal);
  };
  return readWithRouteFallback(once, dtcRouteLeaver(deps, scan, signal));
}
