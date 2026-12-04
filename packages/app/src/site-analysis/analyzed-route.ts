/**
 * Store platforms the platform reader reads from their own data (store API or sitemap listing, then the platform's
 * product reader), in the browser like Shopify (owner 2026-12-04, KAN-311 plan B).
 */
const READER_PLATFORMS: ReadonlySet<string> = new Set([
  "woocommerce",
  "jsonld",
  "bigcommerce",
  "wix",
  "magento",
]);

/**
 * The capture route a newly analysed DTC source starts on. Owner 2026-12-04 (KAN-311 plan B): a single-brand store on
 * a reader-backed platform starts on the Ego `platform` route (browser page, program reader, no capture agent); a
 * custom store goes to the agent; anything else keeps the platform default (null, no `capture` key: Shopify →
 * platform, other multi-brand catalogs → agent). `http` is only ever set by hand (`brands.setDtcSiteRoute`).
 */
export function analyzedCapture(input: {
  platform: string;
  singleBrand: boolean;
}): "agent" | "platform" | null {
  if (input.platform === "custom") {
    return "agent";
  }
  return input.singleBrand && READER_PLATFORMS.has(input.platform) ? "platform" : null;
}
