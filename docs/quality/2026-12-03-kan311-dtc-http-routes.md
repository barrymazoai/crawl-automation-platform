# KAN-311: DTC HTTP capture and site-level routes (2026-12-03)

Brand-enrichment requests of 2026-12-03 produced 0 products: the analysis recorded every store it could not read as
Shopify / WooCommerce / JSON-LD as `custom`, so listing and products went to the Codex agent. Owner direction: platform
fast path over HTTP, browser only when HTTP fails or is blocked, agent only for odd sites, failures visible.

## Commits (worktree `brand-enrich-fix`, on top of `f17b900f`)

| Commit | Step | What |
|---|---|---|
| `cf800280` | 1 | `capture: "http"` for DTC: sitemap listing (BigCommerce `xmlsitemap.php`, Wix `store-products-sitemap.xml`), BigCommerce and Wix readers, `brands.setDtcSiteRoute` (old settings kept in history), dtc HTTP permits (`captureResources.http`) |
| `46af63f2` | 2A | WooCommerce Store API listing (sitemap fallback), Magento reader and product-sitemap filter, WooCommerce template reader (no JSON-LD), shared Open Graph reader, `sitemapUrl` setting |
| `d702526d` | 2B | New analyses start HTTP-readable single-brand stores on `http`; agent records bigcommerce/wix/magento; robots.txt sitemap discovery; `SiteRouteGuard` moves blocked `http` sites to Ego `platform` |
| (this) | 2B | Open Graph price 0 is "not observed" (BigCommerce option-priced products) |

## Routes

- New analysis: single-brand WooCommerce / JSON-LD / BigCommerce / Wix / Magento → `http` when the API has
  `pipeline.channels.dtc.captureResources.http` and `brandScans.siteOrigins` includes `dtc`; Shopify keeps Ego
  `platform`; custom → agent. Existing sources are never moved by a re-analysis.
- An `http` listing that fails (`BRAND_SCAN.ACCESS_CHALLENGE / HTTP_STATUS / NOT_FOUND / NOT_XML / NOT_JSON /
  CATALOG_EMPTY`, `SCRAPERAPI.PROVIDER_FAILURE`) moves the site to `platform` and the same scan reads it again in the
  browser.
- 10 of the latest 20 settled products since the last route change refused (`CAPTURE.ACCESS_CHALLENGE`,
  `SOURCE.ACCESS_CHALLENGE`, `SCRAPERAPI.PROVIDER_FAILURE`) → the site moves to `platform`. Refused products stay
  Reviews. A long ScraperAPI outage looks the same as a 403 and would move `http` sites too; move them back with
  `setDtcSiteRoute`.
- Every move: `dtc_source_settings_history` row (reason `auto: …`) and a warn log "DTC site moved from HTTP to browser
  capture". Nothing moves back automatically.

## Verification (real pages fetched on Server 一; readers run on the saved bytes)

| Site | Platform | Listing | Product page |
|---|---|---|---|
| nutrisupreme.com | BigCommerce | sitemap 112 | price 17.99 USD, stock, 1280px gallery |
| www.azurelivingwell.com | Wix | sitemap 91 | price 31.26 USD, stock |
| www.vousvitamin.com | WooCommerce (no JSON-LD) | Store API 47 | 49.50, description tab; variable product: price not observed, 4 variants queued |
| www.phd.com | Magento | robots.txt → sitemap 117 (no categories) | 25.99 GBP, 8–10 original images, nutrition text |
| www.drinkavvika.com | Shopline (JSON-LD) | sitemap 4 | 31.88 USD, OutOfStock |
| larksupply.co | BigCommerce | sitemap 10 | 32 USD; option-priced item: price not observed |
| en.naturesherbalmax.com | Wix | sitemap 45 | 19 USD, InStock, description |

Temporary Postgres (all migrations): analysis apply chooses the route; existing sources match either start route;
`leaveHttp` moves once with history. Ratio query on production (read-only): index scans, 94 ms for 154 products.
`pnpm check` passes; app 906, adapters integration 115, core 204 tests pass; DTC's 45 failing agent tests and the two
load-sensitive API startup tests are unchanged from the base.

## Existing `custom` / agent sources (28) — candidates for `setDtcSiteRoute` after deploy

| Move to `http` | Stay on agent |
|---|---|
| Nutri Supreme (bigcommerce), Lark Supply (bigcommerce), AzureWell (wix), Nature's Herbalmax (wix), Sky Premium Life (wix; product pages not fetched over plain HTTP, guard falls back if ScraperAPI cannot) | Olonea, Sun Wave Pharma (WooCommerce catalogues, nothing purchasable, all prices 0); Dherbs, Dherbs 180 (shop under `/store/`, Store API 404/403); the 7 zinzino.com multi-brand catalogs (HTTP is single-brand only); Good Natured (Amazon store); Blast Nutrition, TrioMedica, Velovita, Tranont, MAKE Wellness, SNiP, Avini, LongLife, Natures Aid, Nutri&Co (PrestaShop), Bulk Nutrients (Next.js) — no supported platform |

Not covered: Medtrition (informational pages, no prices), Anza and Vytalogy (no products on the site), Amare (SPA →
browser/agent). Kept as is: description images (including PhD's icons) stay with the product, as on every platform,
because Facts panels often live there; Shopline images keep their `?w=1220&h=1500` size.

## Deploy order (owner confirms each step)

1. Push `main`; Server 一 and Server 二 `git pull` + deploy (full SHA, deploy lock). Old code cannot parse the new
   settings values, so both run the new code before any settings change.
2. Private config (mode 600): worker `capture.siteOrigins: ["dtc"]`; API `brandScans.siteOrigins: ["dtc"]`; API
   `pipeline.channels.dtc.captureResources.http` = the ScraperAPI lane gate.
3. `brands.setDtcSiteRoute` for the sites above (owner names them). Today's failed brands are not rerun.

## Plan B (owner 2026-12-04): browser platform reader instead of automatic HTTP

Test run 2026-12-03/04 (13 zero-product sites, sequential analyses): VitaBasix has WooCommerce marks but its Store
API answers 500, so the agent recorded `custom` and 92 products went to the capture agent; Belt Nutrition (Magento,
two brands) went to the agent as multi-brand; Life Nutrients' Store API 503 moved it off `http` without trying its
sitemap. Owner choice: reader-backed stores are captured in Ego with the program reader, like Shopify.

- **Analysis probe** (Server 二, after the nutrition check, before the agent): the home page source is read for
  Shopify / WooCommerce / BigCommerce / Wix / Magento marks (`observedPlatform`), and the store API or sitemap is read
  in the same browser (`probeSitePlatform`, archived under `v3/brand-scans/site-analysis-<id>/`). Brands on the probed
  site take the probed platform when products were listed, or when the agent said custom / JSON-LD. One reason line
  `PLATFORM_PROBE: …`; log `DTC_PLATFORM_PROBE`. A probe that cannot run leaves the agent's answer.
- **Route**: `analyzedCapture` starts single-brand WooCommerce / JSON-LD / BigCommerce / Wix / Magento on `platform`
  for both the API and the Supply Smart enrichment path; `http` only by `setDtcSiteRoute`. Multi-brand non-Shopify
  catalogs stay on the agent. Existing sources match whatever route they are on.
- **Browser listing**: `DtcBrandScan` lists those stores with `readHttpCatalog` over `BrowserListingFetch` (the page
  opens the address, then `fetch`es it from inside the page for the exact bytes; `ListingPages` keeps archive, status,
  type and size checks; same-site only). Anything that cannot be listed is DTC.PLATFORM_UNVERIFIED → agent scan.
- **Store API fallback**: a WooCommerce Store API that is closed, refused, 5xx, not JSON or a ScraperAPI failure is
  listed from the sitemap (was 404 only).

Checks: `pnpm check` passes; affected suites 588 pass / 50 fail, the same 50 as the base. Marks checked on 19 real home
pages (curl on Server 一): 17 correct; the 2 misses were bot-challenge pages that Ego gets past.

## TEXT.CODEX_OUTPUT_LIMIT on Server 二 (2026-12-04)

- Symptom: 1,136 DTC Reviews since 11-14 (VitaBasix 13 today, plus two site analyses) failed in the Codex preflight (`assertCodexModel`), before any model work.
- Cause, measured: `codex exec --approve-for-me` (added 10-02, 92d4cb39) writes `[projects."<cwd>"] trust_level = "trusted"` into the shared `~/.codex/config.toml` for every capture workspace (one per product; a trusted parent directory does not stop it). The file reached 6,383 tables / 1 MB; Codex's `config/read` answer was then 3,088,747 bytes on one line, over the 2 MB line limit of our app-server reader. With the cleaned file the same answer is 15,101 bytes.
- Stop-gap: the temp-workspace tables (dtc-native, brand-research, legacy) were removed by hand (backup `~/.codex/config.toml.before-trust-cleanup-20261204T064335Z`, mode 600); all 1,136 Reviews requeued (owner).
- Fix: every `runCodexCapture` removes its own workspace's table when it ends (`packages/platform/src/codex/capture-trust.ts`; atomic replace, keeps the file mode, leaves any table holding more than `trust_level`).

## DTC.PAGE_LIMIT on Herb To Body (2026-12-04)

- Symptom: 185 of 406 Herb To Body (WooCommerce, Flatsome theme) products ended DTC.PAGE_LIMIT: more than 200 image URLs read from the product.
- Cause, replayed on a new ScraperAPI capture of /p/dong-quai-root-powder (1 credit): the product root `.product.type-product.post-15236` holds two "Must Have Items" sliders of other products' cards (`div.product-small.product.type-product.post-63500`…): 80 of its 90 images, 413 URLs with their srcset sizes. The shared content policy only knew `.related` / `.upsells` / card classes, so the cards counted as the product's own.
- Fix: `productIds` also reads WooCommerce's `type-product post-<id>` class, so a nested product with another post id is foreign content (same rule as another product's `data-product_id`). Replay: 413 URLs / error → 7 images (both pack sizes, two detail images, two icons).

## Permits held by removed Ego spaces (2026-12-05)

- Symptom: two DTC permits (space-16 since 2026-12-04 01:26Z, space-17 since 12:59Z) stayed CLEANUP_UNVERIFIED with
  BROWSER.PAGE_CLEANUP_PENDING for 1,000+ verification rounds, each also holding one mini-model-account unit.
- Cause: their rounds ran in Ego task spaces 5 (crawler-dtc-product-3) and 2 (crawler-brand-website); Ego removed both
  spaces (Ego itself did not restart; process up since 11-27), and their pages went with them. Verification only looked
  for rounds in the worker's current space number, so the old rounds could never be proven ended. Read-only listing on
  Server 二: spaces 0/1/4/6/7, neither page in any crawler space, user space 0 only a New Tab.
- Fix: BrowserRecovery handles a round of this host in another space number: when that space is no longer listed and
  none of the round's pages is in any crawler (agent) space, both pages and round get a `browser-space-gone` proof
  (`egoSpaceGone`, read-only; never closes, claims or takes over a space). Otherwise the round stays pending.
- browser-worker-17 had kept the removed space number since its start, so space-17 reported SPACE_MISSING; a restart
  finds crawler-brand-website by name again.
