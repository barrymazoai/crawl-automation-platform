import type { AmazonSalesRank } from "@crawl-automation/v3-contracts";
import type { AmazonDocument, AmazonElement } from "./dom.js";
import { AMAZON_US, type AmazonSite } from "./site.js";

type Selector = AmazonSalesRank["selector"];

const clean = (text: string) => text.replace(/[‎‏]/gu, "").replace(/\s+/gu, " ").trim();

/** The rank row's label and root entry are the storefront's words (AmazonWords.rankLabel and rankRoot). */
function isRankRow(element: AmazonElement, selector: Selector, site: AmazonSite): boolean {
  const label = element.querySelector(selector === "#prodDetails tr" ? "th" : ".a-text-bold");
  return clean(label?.textContent ?? "").replace(/\s*:$/u, "") === site.words.rankLabel;
}

function rowText(element: AmazonElement, selector: Selector): string {
  const cell = selector === "#prodDetails tr" ? element.querySelector("td") : element;
  return clean(cell?.textContent ?? "");
}

function rootRank(text: string, selector: Selector, site: AmazonSite): AmazonSalesRank | null {
  const groups = text.match(site.words.rankRoot)?.groups;
  const rank = site.words.number(groups?.["rank"] ?? "");
  const category = groups?.["category"]?.trim();
  return category && Number.isSafeInteger(rank) && rank > 0
    ? { rank, category, rawText: text.slice(0, 2000), selector }
    : null;
}

/** Only the selected page's two product-detail layouts, same as the listing date; no keyword fallback. */
export function amazonSalesRank(
  document: AmazonDocument,
  site: AmazonSite = AMAZON_US,
): AmazonSalesRank | null {
  const rows: AmazonSalesRank[] = [];
  for (const selector of ["#detailBullets_feature_div li", "#prodDetails tr"] as const) {
    for (const element of document.querySelectorAll(selector)) {
      const row = isRankRow(element, selector, site)
        ? rootRank(rowText(element, selector), selector, site)
        : null;
      if (row) {
        rows.push(row);
      }
    }
  }
  const first = rows[0];
  if (!first) {
    return null;
  }
  // Detail sections that disagree leave the rank unknown rather than picking one.
  const distinct = new Set(rows.map((row) => `${row.rank}|${row.category}`));
  return distinct.size === 1 ? first : null;
}
