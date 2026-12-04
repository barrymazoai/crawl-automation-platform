import { errorCodeOf } from "@crawl-automation/platform";
import type { ListingScanContext, ListingScanOutcome } from "@crawl-automation/channels-core";
import {
  listedProduct,
  MAX_SITEMAP_BYTES,
  MAX_SITEMAPS,
  sitemapDocument,
  sitemapPlan,
  type SitemapPlan,
} from "./catalog-sitemap-plan.js";
import {
  addCatalogPage,
  catalogOutcome,
  catalogScan,
  readCatalog,
  type CatalogScan,
} from "./catalog-scan-state.js";
import { keepOneLanguage } from "./catalog-language.js";
import type { DtcSitePolicy } from "./site-policy.js";

interface SitemapWalk {
  scan: CatalogScan;
  plan: SitemapPlan;
  origin: string;
  pending: { url: string; typed: boolean }[];
  seen: Set<string>;
}

async function readSitemap(
  walk: SitemapWalk,
  next: { url: string; typed: boolean },
  context: ListingScanContext,
): Promise<void> {
  walk.seen.add(next.url);
  const { read, record } = await readCatalog(walk.scan, context, {
    url: next.url,
    label: `sitemap-${walk.seen.size}`,
    answer: "xml",
    maxBytes: MAX_SITEMAP_BYTES,
  });
  const sitemap = sitemapDocument(read.body);
  record(sitemap.entries.length === 0);
  if (sitemap.kind === "index") {
    walk.pending.push(
      ...childSitemaps(
        walk,
        sitemap.entries.map((entry) => entry.loc),
      ),
    );
    return;
  }
  const scope = { site: walk.scan.site, plan: walk.plan, typed: next.typed };
  const listed = sitemap.entries
    .map((entry) => listedProduct(entry, scope))
    .filter((product) => product !== null);
  addCatalogPage(walk.scan, listed, sitemap.entries.length);
}

/** Only the index's own product sitemaps, on the same site. */
function childSitemaps(walk: SitemapWalk, locs: readonly string[]) {
  return locs
    .filter((loc) => walk.plan.productSitemap.test(loc) && URL.canParse(loc))
    .filter((loc) => new URL(loc).origin === walk.origin)
    .map((loc) => ({ url: loc, typed: true }));
}

/** A missing or non-XML default sitemap sends the walk to the sitemaps robots.txt names. */
const DEFAULT_SITEMAP_MISSING = new Set(["BRAND_SCAN.NOT_FOUND", "BRAND_SCAN.NOT_XML"]);
const MAX_ROBOTS_BYTES = 512 * 1024;

/** The sitemaps a site's robots.txt names on its own origin (phd.com: its index is not at /sitemap.xml). */
async function robotsSitemaps(walk: SitemapWalk, context: ListingScanContext): Promise<string[]> {
  const { read, record } = await readCatalog(walk.scan, context, {
    url: `${walk.origin}/robots.txt`,
    label: "robots",
    answer: "text",
    maxBytes: MAX_ROBOTS_BYTES,
  });
  const named = [...read.body.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)]
    .map((match) => match[1] ?? "")
    .filter((url) => URL.canParse(url) && new URL(url).origin === walk.origin);
  record(named.length === 0);
  return [...new Set(named)];
}

/** The default sitemap, or (when it is missing and none is configured) those robots.txt names. */
async function readStart(
  walk: SitemapWalk,
  next: { url: string; typed: boolean },
  context: ListingScanContext,
): Promise<void> {
  try {
    await readSitemap(walk, next, context);
  } catch (error) {
    if (walk.scan.site.sitemapUrl || !DEFAULT_SITEMAP_MISSING.has(errorCodeOf(error) ?? "")) {
      throw error;
    }
    const named = (await robotsSitemaps(walk, context)).filter((url) => !walk.seen.has(url));
    if (!named.length) {
      throw error;
    }
    walk.pending.push(...named.map((url) => ({ url, typed: false })));
  }
}

/**
 * Owner 2026-12-03 (KAN-311): an `http` site lists its products from its own sitemap (an index is followed into its
 * product sitemaps on the same site); every sitemap is archived before it is parsed.
 */
export async function readSitemapCatalog(
  site: DtcSitePolicy,
  context: ListingScanContext,
): Promise<ListingScanOutcome> {
  const origin = new URL(context.sourceUrl).origin;
  const plan = sitemapPlan(site, origin);
  const walk: SitemapWalk = {
    scan: catalogScan(site, "sitemap"),
    plan,
    origin,
    pending: [{ url: plan.start, typed: false }],
    seen: new Set(),
  };
  for (let next = walk.pending.shift(); next; next = walk.pending.shift()) {
    if (walk.seen.has(next.url)) {
      continue;
    }
    if (walk.seen.size >= MAX_SITEMAPS) {
      walk.scan.capped = true;
      break;
    }
    await (next.url === plan.start ? readStart : readSitemap)(walk, next, context);
  }
  keepOneLanguage(walk.scan);
  return catalogOutcome(walk.scan);
}
