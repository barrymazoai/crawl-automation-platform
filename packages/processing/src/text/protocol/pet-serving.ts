import {
  petServingIn,
  readsPetServing,
  type LabelFormatId,
  type LabelTextCandidate,
} from "@crawl-automation/v3-contracts";
import type { Quote } from "./evidence-lines.js";

/**
 * A pet label's serving, when the answer kept it only as its one column's heading: Amazon's ingredient text prints
 * "Active Ingredients per 2 soft chews:" over the rows and no Serving Size (B002Z8F2OO). Quoted from the heading.
 */
export function quotePetServing(
  candidate: LabelTextCandidate,
  formats: readonly LabelFormatId[],
): void {
  const { formula } = candidate;
  if (formula && !formula.servingSize && formula.columns.length === 1 && readsPetServing(formats)) {
    formula.servingSize = servingOf(formula.columns[0]?.heading ?? null);
  }
}

function servingOf(heading: Quote | null): Quote | null {
  const text = heading && petServingIn(heading.text);
  const at = text ? heading.text.indexOf(text) : -1;
  if (!text || at < 0) {
    return null;
  }
  const start = heading.start + at;
  return { text, start, end: start + text.length };
}
