import type { CommerceEvidence } from "@crawl-automation/channels-core";
import { commerceText } from "./commerce-dom.js";
import type { AmazonElement } from "./dom.js";
import { AMAZON_US, type AmazonSite } from "./site.js";

/** A public badge is a qualified lower bound, never an exact sales count. */
export function salesVolume(
  root: AmazonElement,
  site: AmazonSite = AMAZON_US,
): CommerceEvidence["salesVolume"] {
  const selector = "#socialProofingAsinFaceout_feature_div";
  const text = commerceText(root, selector);
  const match = text?.match(site.words.salesBadge);
  if (!text || text.length > 1000 || !match?.groups) {
    return null;
  }
  return salesBadge({ text, groups: match.groups, selector, site });
}

function salesBadge(input: {
  text: string;
  groups: Record<string, string | undefined>;
  selector: string;
  site: AmazonSite;
}): CommerceEvidence["salesVolume"] {
  const { text, groups, selector, site } = input;
  const { count = "", unit, plus, period = "" } = groups;
  const multiplier = { K: 1000, M: 1_000_000 }[unit?.toUpperCase() ?? ""] ?? 1;
  const lowerBound = site.words.number(count) * multiplier;
  return Number.isSafeInteger(lowerBound) && lowerBound > 0
    ? {
        text,
        lowerBound: String(lowerBound),
        // "1K+", "1K", "100+" (amazon.com) or "Plus de 7 k" (amazon.fr) are lower bounds.
        approximate: Boolean(unit || plus),
        period: site.words.salesMonth.test(period) ? "past_month" : "past_week",
        selector,
      }
    : null;
}
