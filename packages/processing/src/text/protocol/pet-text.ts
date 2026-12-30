import {
  readsPetServing,
  type LabelFormatId,
  type LabelTextCandidate,
} from "@crawl-automation/v3-contracts";
import type { Quote } from "./evidence-lines.js";
import { exclusionCodes } from "./label-exclusions.js";
import { ingredientHeadingAllowed } from "./label-structure.js";
import { quotePetServing } from "./pet-serving.js";

type Row = NonNullable<LabelTextCandidate["formula"]>["columns"][number]["rows"][number];

const rowsOf = (candidate: LabelTextCandidate): Row[] =>
  candidate.formula?.columns.flatMap((column) => column.rows) ?? [];

/**
 * A pet page's ingredient text as it is printed (KAN-341, the 2026-12-30 trial's Reviews). Only pet labels are read
 * this way; a human label's answer is never changed here.
 */
export function readPetText(
  candidate: LabelTextCandidate,
  formats: readonly LabelFormatId[],
): void {
  if (!readsPetServing(formats)) {
    return;
  }
  keepFirstBasis(candidate);
  quotePetServing(candidate, formats);
  // Dosed actives with no separate list are a formula alone, not a complete ingredient list (B015WSNKV0).
  const components = rowsOf(candidate).some((row) => row.kind === "blend_component");
  if (candidate.formula && !candidate.otherIngredients && !components) {
    candidate.ingredientsComplete = false;
  }
}

const TWO_BASES = /^per\s+(\D{1,20}(?:\([^)]{1,20}\))?)\s+(\d[\d,.]*\s*(?:mg|mcg|g|iu)\b)\s+per\s/i;

/** "Per teaspoon (5mL) 25 mg Per ounce (30mL) 150 mg" (B001JTARG8): the first basis and its dose. */
function keepFirstBasis(candidate: LabelTextCandidate): void {
  const { formula } = candidate;
  const [row, ...others] = rowsOf(candidate);
  if (!formula || !row?.amount || others.length) {
    return;
  }
  const [, basis, dose] = TWO_BASES.exec(row.amount.text) ?? [];
  if (basis && dose) {
    formula.servingSize ??= within(row.amount, basis);
    row.amount = within(row.amount, dose);
  }
}

function within(quote: Quote, text: string): Quote {
  const start = quote.start + quote.text.indexOf(text);
  return { text, start, end: start + text.length };
}

const INACTIVE = /^inactive\s+ingredients?\s*:?$/i;

/** The label check codes a pet page's text keeps. */
export function petTextCodes(
  candidate: LabelTextCandidate,
  codes: readonly string[],
  at: { text: string; policyVersion: string; formats: readonly LabelFormatId[] | undefined },
): string[] {
  if (!readsPetServing(at.formats)) {
    return [...codes];
  }
  return codes.filter((code) => {
    if (code === "LABEL.INGREDIENT_HEADING_INVALID") {
      return !inactiveAfterRows(candidate, at.text);
    }
    if (code === "LABEL.COVERAGE_UNCERTAIN") {
      return exclusionCodes({ ...at, candidate: withoutPageText(candidate, at.text) }).length > 0;
    }
    // Enzyme or probiotic groups read as blends, with no inactive list printed (B002YGORPW): the formula stands.
    return !(
      code === "LABEL.INGREDIENTS_INCOMPLETE" &&
      candidate.formulaComplete &&
      !candidate.otherIngredients
    );
  });
}

/** "… Selenium 1Ppm Inactive Ingredients:", "… 148 mg” INACTIVE INGREDIENTS:": the list right after the last row. */
function inactiveAfterRows(candidate: LabelTextCandidate, text: string): boolean {
  const { otherIngredients: other } = candidate;
  if (!other || !INACTIVE.test(other.heading.text.trim()) || !ingredientHeadingAllowed(other)) {
    return false;
  }
  const ends = rowsOf(candidate).map((row) => Math.max(row.name.end, row.amount?.end ?? 0));
  const last = Math.max(0, ...ends.filter((end) => end <= other.heading.start));
  return last > 0 && /^[\s"'“”’.,;)\]]*$/u.test(text.slice(last, other.heading.start));
}

const BLEND_OF = /^an?\s+proprietary\s+blend\s+of$/i;
const ABOUT_ITEM = /(?:^|\n)\s*About this item\s*(?=\n)/i;

/**
 * Liquid-Vet B07BD7RL8B: the words between a blend and its parts, and Amazon's "About this item" bullets printed after
 * the label ("combining 1500 mg glucosamine PLUS, MSM"), are no label content.
 */
function withoutPageText(candidate: LabelTextCandidate, text: string): LabelTextCandidate {
  const rows = rowsOf(candidate);
  const last = Math.max(
    0,
    ...rows.map((row) => Math.max(row.name.end, row.amount?.end ?? 0)),
    ...(candidate.otherIngredients?.items ?? []).map((item) => item.end),
  );
  const about = last ? ABOUT_ITEM.exec(text.slice(last)) : null;
  const bullets = about ? last + about.index : Infinity;
  const blend = rows.some((row) => row.kind === "blend_total");
  const exclusions = candidate.exclusions.filter(
    ({ quote, reason }) =>
      !(blend && reason === "noise" && BLEND_OF.test(quote.text.trim())) &&
      !(reason === "marketing" && quote.start >= bullets),
  );
  return { ...candidate, exclusions };
}
