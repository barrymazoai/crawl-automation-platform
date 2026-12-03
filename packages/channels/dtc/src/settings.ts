import { z } from "zod";
import { dtcSitePolicy } from "./site-policy.js";

const siteFields = {
  siteKey: z
    .string()
    .max(253)
    .regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*\.[a-z]{2,}$/),
  platform: z.enum(["shopify", "woocommerce", "jsonld", "bigcommerce", "wix", "magento", "custom"]),
  /**
   * Overrides the platform's default capture route (owner 2026-10-20); absent keeps the default. `http` (owner
   * 2026-12-03, KAN-311): the site's sitemap or catalog API lists the products and the product pages are captured
   * over HTTP on the pipeline worker, without a browser or a model.
   */
  capture: z.enum(["platform", "agent", "http"]).optional(),
  /** The sitemap the site's own robots.txt names, when it is not at the platform's usual address (KAN-311). */
  sitemapUrl: z.url().max(4096).optional(),
};
const catalogAddress = z.url().max(4096);
const brandCatalog = z.strictObject({
  brand: z.string().trim().min(1).max(1000),
  catalogUrl: catalogAddress,
  /**
   * Owner 2026-11-04 (KAN-253): a catalog on a brand family's own site; the catalog, not the page's vendor, names the
   * brand (naturesway.com lists vendor "NW" for Alive!, Sambucus and Umcka). Set only by brand enrichment.
   */
  ownerBrand: z.string().trim().min(1).max(1000).optional(),
});

function ownCatalog(siteKey: string, catalogUrl: string): boolean {
  if (!URL.canParse(catalogUrl)) {
    return false;
  }
  const url = new URL(catalogUrl);
  return url.origin === `https://${siteKey}` && !url.username && !url.password && !url.hash;
}

const singleBrand = z.strictObject({
  ...siteFields,
  // Existing private configs without kind keep their single-brand meaning.
  kind: z.literal("single-brand").optional(),
  catalogUrl: catalogAddress,
});
const multiBrand = z.strictObject({
  ...siteFields,
  kind: z.literal("multi-brand"),
  brands: z.array(brandCatalog).min(1),
});

function captureRouteIssue(site: {
  platform: string;
  capture?: string | undefined;
  kind?: string | undefined;
}): string | null {
  if (site.platform === "custom" && (site.capture === "platform" || site.capture === "http")) {
    return "Custom stores require agent capture";
  }
  // A sitemap does not say which brand a product belongs to: HTTP listing is for brand-owned stores only.
  if (site.capture === "http" && site.kind === "multi-brand") {
    return "HTTP capture is for single-brand sites";
  }
  return null;
}

/** Shared validation for private settings and browser-verified, persisted source settings. */
export const DtcSiteSettingsSchema = z.union([singleBrand, multiBrand]).superRefine((site, ctx) => {
  const routeIssue = captureRouteIssue(site);
  if (routeIssue) {
    ctx.addIssue({ code: "custom", message: routeIssue });
  }
  const catalogs = site.kind === "multi-brand" ? site.brands : [site];
  if (site.sitemapUrl && !ownCatalog(site.siteKey, site.sitemapUrl)) {
    ctx.addIssue({ code: "custom", message: "The sitemap must be on the site's HTTPS origin" });
  }
  if (catalogs.some((entry) => !ownCatalog(site.siteKey, entry.catalogUrl))) {
    ctx.addIssue({ code: "custom", message: "Catalogs must be on the site's HTTPS origin" });
  }
  if (site.kind !== "multi-brand") {
    return;
  }
  const names = site.brands.map((entry) => entry.brand.toLowerCase());
  const urls = site.brands.map((entry) => entry.catalogUrl);
  if (new Set(names).size !== names.length || new Set(urls).size !== urls.length) {
    ctx.addIssue({ code: "custom", message: "Each site needs unique brands and catalog URLs" });
  }
});

export const DtcSettingsSchema = z.strictObject({
  sites: z
    .array(DtcSiteSettingsSchema)
    .refine((sites) => new Set(sites.map((site) => site.siteKey)).size === sites.length, {
      message: "DTC site keys must be unique",
    })
    .default([]),
});

/** Shared by the API and worker so addresses, capture and planning use the same site policies. */
export function configuredDtcSites(settings?: z.infer<typeof DtcSettingsSchema>) {
  return (settings?.sites ?? []).map((site) =>
    dtcSitePolicy(site.kind === "multi-brand" ? site : { ...site, kind: "single-brand" }),
  );
}
