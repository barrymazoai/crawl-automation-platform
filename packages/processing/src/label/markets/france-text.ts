import {
  isIngredientHeading,
  type LabelFormatId,
  type LabelTextCandidate,
} from "@crawl-automation/v3-contracts";
import { exclusionCodes } from "../../text/protocol/label-exclusions.js";
import { DOSE } from "../../text/protocol/label-rows.js";

/**
 * KAN-301 (owner 2026-11-28): amazon.fr page text, read in the France rules only. Forté Pharma and other French
 * sellers print their label on the page as one ingredient list with the daily dose of each active in brackets
 * («INGRÉDIENTS (par dose journalière) : Eau, extrait de ginseng (3000 mg), miel, …»), around the store's own page
 * text. 31 of the first 50 amazon.fr products were Reviews of that reading.
 */

type Candidate = LabelTextCandidate;
type Column = NonNullable<Candidate["formula"]>["columns"][number];
type Row = Column["rows"][number];

/** The web text hooks of a market's label rules (market-rules.ts). */
interface TextRules {
  readonly market: string;
  textCandidate(candidate: Candidate, formats: readonly LabelFormatId[], text: string): void;
  textCodes(
    candidate: Candidate,
    codes: readonly string[],
    at: { text: string; policyVersion: string },
  ): string[];
}

/** France: the given rules (India's, as every non-US storefront), and the French page text rules below. */
export function franceRules<Rules extends TextRules>(base: Rules): Rules {
  const rules: TextRules = {
    ...base,
    market: "fr",
    textCandidate: (candidate, formats, text) => {
      base.textCandidate(candidate, formats, text);
      franceTextCandidate(candidate, formats, text);
    },
    textCodes: (candidate, codes, at) => franceTextCodes(candidate, codes, at),
  };
  return rules as Rules;
}

/** The answer as French pages print a label, before it is checked. */
export function franceTextCandidate(
  candidate: Candidate,
  formats: readonly LabelFormatId[],
  text: string,
): void {
  listReadAsFormula(candidate, formats, text);
  dosedItemsBackInList(candidate, text);
  withoutUndosedFormula(candidate);
}

/**
 * An ingredient list read as a table (B0CCW8W8YP, B0GHS6K3RM, B07GWSVXNJ: a column headed «INGRÉDIENTS (par dose
 * journalière)», one row per ingredient, most without an amount) is the ingredient list: every item in printed
 * order, and the items printed with a dose also as formula rows.
 */
function listReadAsFormula(
  candidate: Candidate,
  formats: readonly LabelFormatId[],
  text: string,
): void {
  const formula = candidate.formula;
  const index = formula?.columns.findIndex(
    (column) => !!column.heading && isIngredientHeading(column.heading.text, formats),
  );
  if (!formula || index === undefined || index < 0 || candidate.otherIngredients) {
    return;
  }
  const column = formula.columns[index] as Column & { heading: NonNullable<Column["heading"]> };
  const items = listItems(column.rows, text);
  if (items.length === 0) {
    return;
  }
  candidate.otherIngredients = { heading: column.heading, items };
  candidate.ingredientsComplete = candidate.ingredientsComplete || candidate.formulaComplete;
  const dosed: Row[] = column.rows
    .filter((row) => row.kind !== "group_header" && row.amountStatus === "printed" && row.amount)
    .map((row) => ({ ...row, kind: "nutrient", parentRowIndex: null }));
  const others = formula.columns.filter((_, at) => at !== index);
  const columns = dosed.length ? [{ ...column, heading: null, rows: dosed }, ...others] : others;
  if (columns.length) {
    candidate.formula = { ...formula, columns };
  } else {
    noFormula(candidate);
  }
}

/**
 * One list item per entry: a group read as a header and its members («Agents de charge (cellulose microcristalline,
 * gomme d'acacia)», B08HP2NT7L) is the one entry it is printed as.
 */
function listItems(rows: readonly Row[], text: string): Row["name"][] {
  const items: Row["name"][] = [];
  rows.forEach((row, index) => {
    if (row.kind !== "group_header") {
      if (row.parentRowIndex === null || rows[row.parentRowIndex]?.kind !== "group_header") {
        items.push(listItem(row, text));
      }
      return;
    }
    const members = rows.filter((member) => member.parentRowIndex === index);
    const last = members.at(-1);
    if (!last) {
      return;
    }
    const lastEnd = listItem(last, text).end;
    const end = text[lastEnd] === ")" ? lastEnd + 1 : lastEnd;
    items.push({ text: text.slice(row.name.start, end), start: row.name.start, end });
  });
  return items;
}

/**
 * Actives the model moved from the list to the formula (B0F7LGR7K8: «Maltodextrine, D-mannose (2000mg), extrait de
 * canneberge (…) (198mg …), arôme (framboise)» read as formula rows between list items) go back to their place in
 * the list too; they stay formula rows.
 */
function dosedItemsBackInList(candidate: Candidate, text: string): void {
  const other = candidate.otherIngredients;
  const last = other?.items.at(-1);
  if (!other || !last || !candidate.formula) {
    return;
  }
  const inside = candidate.formula.columns
    .flatMap((column) => column.rows)
    .filter(
      (row) =>
        row.kind !== "group_header" &&
        row.name.start > other.heading.end &&
        row.name.start < last.end &&
        !other.items.some((item) => row.name.start < item.end && item.start < row.name.end),
    )
    .map((row) => listItem(row, text));
  if (inside.length) {
    other.items = [...other.items, ...inside].sort((left, right) => left.start - right.start);
  }
}

/**
 * The list item a row was read from: its name, and its dose when printed in the same entry right after it
 * («extrait de ginseng (Panax ginseng CA Meyer) (3000 mg)»), with the bracket that closes the dose.
 */
function listItem(row: Row, text: string): Row["name"] {
  const { name, amount } = row;
  const between = amount ? text.slice(name.end, amount.start) : "";
  if (!amount || amount.start < name.end || /[,;\n]/.test(between) || between.length > 80) {
    return name;
  }
  const end = between.includes("(") && text[amount.end] === ")" ? amount.end + 1 : amount.end;
  return { text: text.slice(name.start, end), start: name.start, end };
}

/**
 * A formula without a single printed amount, beside a complete ingredient list, is no label table: a store's bullet
 * («FORMULE 4 ACTIFS NATURELS (Complexe 4G) + VITAMINE C», B075R95WKB) read as its only row. The list stands alone,
 * which is a usable label (owner 2026-10-25).
 */
function withoutUndosedFormula(candidate: Candidate): void {
  const rows = candidate.formula?.columns.flatMap((column) => column.rows) ?? [];
  if (
    rows.length > 0 &&
    rows.every((row) => !row.amount) &&
    candidate.otherIngredients &&
    candidate.ingredientsComplete
  ) {
    noFormula(candidate);
  }
}

function noFormula(candidate: Candidate): void {
  candidate.formula = null;
  candidate.formulaComplete = false;
  if (!candidate.issues.some((issue) => issue.code === "FORMULA_MISSING")) {
    candidate.issues.push({
      code: "FORMULA_MISSING",
      detail: "The page prints an ingredient list without a facts table.",
    });
  }
}

/** The label check codes the France rules keep. */
export function franceTextCodes(
  candidate: Candidate,
  codes: readonly string[],
  at: { text: string; policyVersion: string },
): string[] {
  return codes.filter((code) => {
    if (code === "LABEL.INGREDIENT_ITEMS_ARE_ROWS") {
      return !quantifiedList(candidate);
    }
    if (code === "LABEL.COVERAGE_UNCERTAIN") {
      return candidate.exclusions.some(
        (exclusion) =>
          exclusionCodes({ candidate: { ...candidate, exclusions: [exclusion] }, ...at }).length >
            0 && !frenchPageText(exclusion),
      );
    }
    return true;
  });
}

/**
 * A dose after an ingredient («gelée royale (500 mg)», «extrait de maca (Lepidium meyenii Walp.) (375)», B08HP2N1N3,
 * B08RZK1KHH) is how French lists state the amount of each active: still the ingredient list.
 */
function quantifiedList(candidate: Candidate): boolean {
  const items = candidate.otherIngredients?.items ?? [];
  const dosed = items.filter((item) => DOSE.test(item.text) || BARE_DOSE.test(item.text));
  // A facts table read as a list has a dose on every row; a French list also names undosed excipients.
  return dosed.length > 0 && dosed.length < items.length;
}
/** French lists may print the dose bare, its unit in the heading («(375)», «INGRÉDIENTS mg par dose journalière»). */
const BARE_DOSE = /\(\s*\d[\d\s.,]*\s*(?:soit|dont|équivalent|\))/iu;

type Exclusion = Candidate["exclusions"][number];

/** amazon.fr's own page words around a label (the counterparts of the English page's). */
const PAGE_WORDS =
  /^(?:›\s*)?(?:À propos de cet article|Voir plus(?: de détails)?|Description du produit|Mode d['’]emploi|Avertissement de sûreté|Informations importantes|Ingrédients|Conseils d['’]utilisation|Clause de non-responsabilité|Précautions d['’]emploi)\s*:?$/iu;
/** French allergen words (EU allergen list) in a store's or a label's allergen line. */
const FRENCH_ALLERGEN =
  /\b(?:allerg\p{L}*|lait|lactose|gluten|bl[ée]|soja|poissons?|crustac[ée]s|mollusques|œufs?|oeufs?|fruits\s+[àa]\s+coques?|arachides?|s[ée]same|c[ée]leri|moutarde|lupin|sulfites)\b/iu;
const AROUND = new Set(["marketing", "directions", "metadata", "heading", "noise"]);

/**
 * French page text the model may leave out: the page's own words, an allergen line, and around or between the
 * label's parts, page text with no dose (with a dose it may be label content, and stays for Review as in English).
 */
function frenchPageText(exclusion: Exclusion): boolean {
  const text = exclusion.quote.text.trim();
  if (PAGE_WORDS.test(text)) {
    return true;
  }
  if (exclusion.reason === "allergen") {
    return FRENCH_ALLERGEN.test(text);
  }
  return AROUND.has(exclusion.reason) && !DOSE.test(text);
}
