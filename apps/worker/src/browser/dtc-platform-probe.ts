import {
  probeSitePlatform,
  type DtcListingReads,
  type PlatformProbe,
} from "@crawl-automation/channel-dtc";
import { errorCodeOf, type EgoPages } from "@crawl-automation/platform";
import type { SiteAnalysis } from "@crawl-automation/v3-contracts";
import type { CoreParts } from "../core-parts.js";

const READ_TIMEOUT_MS = 45_000;

/** The submitted page as the browser landed on it, kept before its source is read. */
async function homePage(
  parts: CoreParts,
  at: { browser: Pick<EgoPages, "read">; input: SiteAnalysis },
  signal: AbortSignal,
) {
  const { browser, input } = at;
  const page = await browser.read(
    { url: input.url, readySelector: "body", timeoutMs: READ_TIMEOUT_MS },
    signal,
  );
  const archiveKey = `v3/site-analysis/${input.analysisId}/probe-home.html`;
  await parts.publication.publish(archiveKey, Buffer.from(page.html), "text/html", signal);
  return { url: page.url, html: page.html, archiveKey };
}

/**
 * Owner 2026-12-04 (KAN-311 plan B): the program's platform probe, after the nutrition check and before the agent.
 * Its home page and listing reads are kept as analysis evidence; a probe that cannot run lets the analysis continue
 * with the agent's own platform answer.
 */
export function dtcPlatformProbe(
  parts: CoreParts,
  deps: { browser: Pick<EgoPages, "read">; listing: DtcListingReads },
) {
  return async (
    input: SiteAnalysis,
    progress: (key: string) => Promise<void>,
    signal: AbortSignal,
  ): Promise<PlatformProbe | null> => {
    try {
      const home = await homePage(parts, { browser: deps.browser, input }, signal);
      const analysisId = input.analysisId;
      const probe = await probeSitePlatform({ home, analysisId, listing: deps.listing }, signal);
      for (const key of probe.archiveKeys) {
        await progress(key);
      }
      const { archiveKeys: _keys, ...found } = probe;
      parts.log.info(
        { event: "DTC_PLATFORM_PROBE", url: input.url, ...found },
        "DTC platform probe",
      );
      return probe;
    } catch (error) {
      signal.throwIfAborted();
      parts.log.warn(
        {
          event: "DTC_PLATFORM_PROBE_UNAVAILABLE",
          url: input.url,
          code: errorCodeOf(error),
          err: error,
        },
        "DTC platform probe could not run; the analysis continues",
      );
      return null;
    }
  };
}
