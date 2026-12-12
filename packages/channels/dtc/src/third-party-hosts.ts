/**
 * Marketplaces, retailers, social sites and payment/review services: never a brand's own website. Their pages are
 * neither DTC catalogs nor DTC products, and a DTC site policy never claims their addresses (KAN-301: one DTC source
 * on an Amazon Store page made every Amazon Store brand scan match two scanners).
 */
const THIRD_PARTY_HOST =
  /(^|\.)(amazon\.[a-z.]+|amzn\.to|target\.com|walmart\.com|iherb\.com|gnc\.com|swansonvitamins\.com|ebay\.[a-z.]+|costco\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|youtube\.com|tiktok\.com|linkedin\.com|pinterest\.com|paypal\.com|stripe\.com|klarna\.com|affirm\.com|afterpay\.com|trustpilot\.com|yotpo\.com|google\.[a-z.]+|doubleclick\.net)$/i;

export function isThirdPartyHost(hostname: string): boolean {
  return THIRD_PARTY_HOST.test(hostname);
}

/** An unparseable address is not a third-party one; its own validation rejects it. */
export function isThirdPartyUrl(raw: string): boolean {
  try {
    return isThirdPartyHost(new URL(raw).hostname);
  } catch {
    return false;
  }
}
