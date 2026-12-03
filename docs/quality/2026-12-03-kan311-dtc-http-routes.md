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
