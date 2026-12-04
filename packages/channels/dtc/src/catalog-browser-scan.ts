import {
  platformPageErrors,
  type BrowserScanRequest,
  type ListingPageRead,
  type ListingPageRequest,
  type ListingScanOutcome,
} from "@crawl-automation/channels-core";
import { errorCodeOf } from "@crawl-automation/platform";
import type { DtcBrandScanResult, DtcListingPage } from "./brand-scan-model.js";
import { dtcBrandEvidence } from "./brand-evidence.js";
import { dtcBrandSource, type DtcBrandSource } from "./brand-source.js";
import { readHttpCatalog } from "./catalog-store-api.js";
import type { DtcSitePolicy } from "./site-policy.js";

/** The archived listing reads of one scan (`ListingPages` over the browser). */
export interface DtcListingReads {
  read(request: ListingPageRequest, signal: AbortSignal): Promise<ListingPageRead>;
}

function pause(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

function scanPages(
  outcome: ListingScanOutcome,
  scope: { site: DtcSitePolicy; source: DtcBrandSource },
): DtcListingPage[] {
  const { site, source } = scope;
  const brandEvidence = dtcBrandEvidence(site, null, source);
  return outcome.pages.map((page) => ({
    ...page,
    products: page.products.map((product) => ({
      ...product,
      brand: source.brand,
      seller: site.siteKey,
      brandBasis: "source" as const,
      brandEvidence,
    })),
  }));
}

/** The store's products from its store API or sitemaps; any failure is the reason the agent takes over. */
async function listCatalog(
  scan: { request: BrowserScanRequest; site: DtcSitePolicy; listing: DtcListingReads },
  signal: AbortSignal,
): Promise<ListingScanOutcome> {
  const { request, site, listing } = scan;
  try {
    return await readHttpCatalog(site, {
      sourceUrl: request.sourceUrl,
      signal,
      read: async (page) => {
        await request.checkpoint?.();
        const at = {
          ...page,
          scanId: request.scanId,
          channel: "dtc" as const,
          origins: site.origins,
        };
        return listing.read(at, signal);
      },
      pause: (milliseconds) => pause(milliseconds, signal),
    });
  } catch (cause) {
    signal.throwIfAborted();
    const details = { code: errorCodeOf(cause) ?? null };
    throw platformPageErrors.create("DTC.PLATFORM_UNVERIFIED", { cause, details });
  }
}

/**
 * Owner 2026-12-04 (KAN-311 plan B): a single-brand WooCommerce / JSON-LD / BigCommerce / Wix / Magento store on the
 * `platform` route is listed in the browser from the same store API and sitemaps the `http` route reads, archived
 * before it is parsed. A store that cannot be listed this way (nothing found, refused, a browser failure) is
 * DTC.PLATFORM_UNVERIFIED with the reason, so the scan router hands it to the agent as before.
 */
export async function scanReaderCatalog(
  scan: { request: BrowserScanRequest; site: DtcSitePolicy; listing: DtcListingReads | undefined },
  signal: AbortSignal,
): Promise<DtcBrandScanResult> {
  const { request, site, listing } = scan;
  const readable = site.platform !== "custom" && site.platform !== "unverified";
  if (!listing || !readable || site.kind !== "single-brand") {
    throw platformPageErrors.create("DTC.PLATFORM_UNVERIFIED");
  }
  const source = dtcBrandSource(request.sourceUrl, [site]);
  const outcome = await listCatalog({ request, site, listing }, signal);
  const pages = scanPages(outcome, { site, source });
  if (!pages.some((page) => page.products.length)) {
    throw platformPageErrors.create("DTC.PLATFORM_UNVERIFIED", { details: { code: outcome.code } });
  }
  return {
    sourceUrl: request.sourceUrl,
    source,
    pages,
    complete: outcome.complete,
    soldHere: true,
    archiveKeys: outcome.metrics.attempts.flatMap((attempt) =>
      attempt.archiveKey ? [attempt.archiveKey] : [],
    ),
    stopped: outcome.complete ? "end" : "page_limit",
  };
}
