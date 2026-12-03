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
    await readSitemap(walk, next, context);
  }
  return catalogOutcome(walk.scan);
}
