import type { AnalyzedBrand, SiteAnalysisResult } from "@crawl-automation/v3-contracts";
import { errorCodeOf } from "@crawl-automation/platform";
import type { DtcListingReads } from "../catalog-browser-scan.js";
import { readHttpCatalog } from "../catalog-store-api.js";
import { dtcSitePolicy } from "../site-policy.js";
import { platformHint } from "./data.js";
import type { AnalysisPage } from "./pages.js";

type Platform = AnalyzedBrand["platform"];

/** Page-source marks of the other reader-backed platforms (the same ones the analysis agent is told to look for). */
const MARKS: readonly (readonly [Platform, RegExp])[] = [
  ["bigcommerce", /cdn\d*\.bigcommerce\.com|\bBCData\b/],
  ["wix", /static\.wixstatic\.com|content="Wix\.com Website Builder"/i],
  ["magento", /text\/x-magento-init|\/static\/version\d+\//],
];

/** The store platform the home page's own source shows, or null when it shows none. */
export function observedPlatform(page: AnalysisPage): Platform | null {
  const hint = platformHint(page);
  if (hint === "shopify" || hint === "woocommerce") {
    return hint;
  }
  return MARKS.find(([, mark]) => mark.test(page.html))?.[0] ?? null;
}

export interface PlatformProbe {
  /** The site's host as the home page landed, e.g. www.vitabasix.com. */
  host: string;
  platform: Platform | null;
  /** How the product list was read ("store-api", "sitemap"), or null when it was not read. */
  read: string | null;
  products: number;
  code: string | null;
  archiveKeys: string[];
}

/**
 * Owner 2026-12-04 (KAN-311 plan B): before the agent looks at a site, the program reads the home page's source for
 * its platform and, for a reader-backed store, lists its products from the store API or sitemap in the same browser,
 * exactly as the `platform` scan will. The result decides the platform, not the agent's impression.
 */
export async function probeSitePlatform(
  input: { home: AnalysisPage; analysisId: string; listing: DtcListingReads },
  signal: AbortSignal,
): Promise<PlatformProbe> {
  const { home, listing } = input;
  const url = new URL(home.url);
  const platform = observedPlatform(home);
  const probe = { host: url.hostname, platform, read: null, products: 0, code: null };
  if (!platform || platform === "shopify") {
    return { ...probe, archiveKeys: [home.archiveKey] };
  }
  const site = dtcSitePolicy({
    siteKey: url.hostname,
    platform,
    catalogUrl: `${url.origin}/`,
    capture: "platform",
  });
  const scanId = `site-analysis-${input.analysisId}`;
  try {
    const outcome = await readHttpCatalog(site, {
      sourceUrl: `${url.origin}/`,
      signal,
      read: (page) =>
        listing.read({ ...page, scanId, channel: "dtc", origins: site.origins }, signal),
      pause: () => Promise.resolve(),
    });
    const keys = outcome.metrics.attempts.flatMap((at) => (at.archiveKey ? [at.archiveKey] : []));
    return {
      ...probe,
      read: outcome.metrics.reads.find((read) => read.succeeded)?.read ?? null,
      products: outcome.pages.reduce((sum, page) => sum + page.products.length, 0),
      code: outcome.code,
      archiveKeys: [home.archiveKey, ...keys],
    };
  } catch (error) {
    signal.throwIfAborted();
    return { ...probe, code: errorCodeOf(error) ?? "UNKNOWN", archiveKeys: [home.archiveKey] };
  }
}

/** The probe in one line, kept in the analysis reasons. */
export function probeReason(probe: PlatformProbe): string {
  const listed = probe.read
    ? `${probe.read} ${probe.products}`
    : `not listed (${probe.code ?? "-"})`;
  return `PLATFORM_PROBE: ${probe.host} ${probe.platform ?? "no platform marks"}; ${listed}`;
}

/**
 * The analysed brands on the probed site take the probed platform when the program listed products there, or when
 * the agent could only call it custom / JSON-LD although the page source names a platform. Brands on other domains
 * keep the agent's answer.
 */
export function withProbedPlatform(
  result: SiteAnalysisResult,
  probe: PlatformProbe,
): SiteAnalysisResult {
  const platform = probe.platform;
  const brands = result.brands.map((brand) => {
    const sameSite = brand.domain.replace(/^www\./, "") === probe.host.replace(/^www\./, "");
    const weak = brand.platform === "custom" || brand.platform === "jsonld";
    return platform && sameSite && brand.platform !== platform && (probe.products > 0 || weak)
      ? { ...brand, platform }
      : brand;
  });
  return { ...result, brands, reasons: [...result.reasons, probeReason(probe)] };
}
