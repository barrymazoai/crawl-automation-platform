import { z } from "zod";
import {
  allowedTarget,
  type ScraperApiPage,
  type ScraperApiRequest,
} from "@crawl-automation/platform";
import { brandScanErrors } from "./brand-scan.js";

const READ_TIMEOUT_MS = 45_000;

/**
 * One task page opens the address (so the site's own cookies and checks apply), then asks the site for the same
 * address from inside the page and hands back its exact bytes: a browser shows JSON and XML as its own viewer page,
 * never the original answer.
 */
export const RAW_LISTING_ROUND = `
const read = params.read;
await page.goto(read.url, { timeout: read.timeoutMs, waitUntil: "domcontentloaded" });
return await page.evaluate(async ({ url, maxBytes }) => {
  // A page that moved to another site (www.) is asked for where it landed; the caller checks that site.
  const answer = await fetch(location.origin === new URL(url).origin ? url : location.href, { credentials: "include" });
  const bytes = new Uint8Array(await answer.arrayBuffer());
  const head = { status: answer.status, url: answer.url, contentType: answer.headers.get("content-type"), byteSize: bytes.byteLength };
  if (bytes.byteLength > maxBytes) {
    return { ...head, body: null };
  }
  let binary = "";
  for (let at = 0; at < bytes.length; at += 32768) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 32768));
  }
  return { ...head, body: btoa(binary) };
}, { url: read.url, maxBytes: read.maxBytes });`;

const RawAnswerSchema = z.object({
  status: z.number().int(),
  url: z.string(),
  contentType: z.string().nullable(),
  byteSize: z.number().int(),
  body: z.string().nullable(),
});

/**
 * Owner 2026-12-04 (KAN-311 plan B): a DTC `platform` site's store API, sitemaps and robots.txt read in the Ego
 * browser instead of through ScraperAPI. Shaped like the ScraperAPI client so `ListingPages` keeps doing the archive
 * and the status, type and size checks; it never leaves the request's own sites.
 */
export class BrowserListingFetch {
  readonly provider: string;

  constructor(
    private readonly browser: {
      readonly provider: string;
      round(body: string, params: object, signal: AbortSignal): Promise<unknown>;
    },
  ) {
    this.provider = browser.provider;
  }

  async get(request: ScraperApiRequest, signal: AbortSignal): Promise<ScraperApiPage> {
    const origins = request.origins ?? [];
    const target = allowedTarget(request.target, origins).href;
    const read = { url: target, timeoutMs: READ_TIMEOUT_MS, maxBytes: request.maxBytes };
    const raw = RawAnswerSchema.parse(
      await this.browser.round(RAW_LISTING_ROUND, { read }, signal),
    );
    if (raw.body === null) {
      throw request.tooLarge();
    }
    const landed = raw.url || target;
    if (!origins.includes(new URL(landed).origin)) {
      throw brandScanErrors.create("BRAND_SCAN.URL", { details: { finalUrl: landed } });
    }
    return {
      status: raw.status,
      url: landed,
      contentType: raw.contentType,
      // fetch() hands back the decoded body, so it is never still compressed here.
      contentEncoding: null,
      bytes: Buffer.from(raw.body, "base64"),
      creditCost: 0,
    };
  }
}
