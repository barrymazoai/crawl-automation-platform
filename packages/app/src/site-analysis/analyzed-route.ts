/**
 * Owner 2026-12-03 (KAN-311 step 2B): store platforms whose product lists and product pages are read over plain
 * HTTP (store API or sitemap, then the platform's own reader). Shopify keeps its proven Ego platform route.
 */
const HTTP_PLATFORMS: ReadonlySet<string> = new Set([
  "woocommerce",
  "jsonld",
  "bigcommerce",
  "wix",
  "magento",
]);

/**
 * The capture route a newly analysed DTC source starts on: a custom store goes to the agent; a single-brand store on
 * an HTTP-readable platform starts on `http` when this deployment can capture DTC over HTTP; anything else keeps the
 * platform default (null, no `capture` key). An `http` site that turns out blocked is moved off it automatically
 * (SiteRouteGuard).
 */
export function analyzedCapture(input: {
  platform: string;
  singleBrand: boolean;
  httpCapture: boolean;
}): "agent" | "http" | null {
  if (input.platform === "custom") {
    return "agent";
  }
  return input.httpCapture && input.singleBrand && HTTP_PLATFORMS.has(input.platform)
    ? "http"
    : null;
}
