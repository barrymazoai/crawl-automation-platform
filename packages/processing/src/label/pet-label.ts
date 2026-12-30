import {
  petServingIn,
  readsPetServing,
  type LabelFormatId,
  type LabelImageCandidate,
} from "@crawl-automation/v3-contracts";

type Formula = NonNullable<LabelImageCandidate["formula"]>;

const NUMBER = String.raw`\d[\d,.]*(?:\s*[x×]\s*10\^?\d+)?`;
const DOSE_UNIT = String.raw`(?:mg|mcg|µg|μg|g|iu|cfu|million|billion)\b(?!\s*\/)`;
/** "12% 960 mg", "10,000 IU/kg 80 IU": a guaranteed analysis prints the food's concentration before the dose. */
const AFTER_CONCENTRATION = new RegExp(
  String.raw`^${NUMBER}\s*(?:%|(?:mg|mcg|g|iu|cfu)\s*\/\s*(?:kg|g|lb))\s+(${NUMBER}\s*${DOSE_UNIT}.*)$`,
  "i",
);

/** The dose of a pet label's amount that prints a concentration first; null when it prints one amount. */
export function petDose(amount: string): string | null {
  return AFTER_CONCENTRATION.exec(amount.trim())?.[1] ?? null;
}

/** Pet image labels (KAN-341, 2026-12-30): a concentration printed before the dose is left out of the amount. */
export function keepPetDoses(
  formula: Formula | null,
  formats: readonly LabelFormatId[] | undefined,
): void {
  if (!readsPetServing(formats)) {
    return;
  }
  for (const row of formula?.columns.flatMap((column) => column.rows) ?? []) {
    const dose = row.amount && petDose(row.amount.text);
    if (row.amount && dose) {
      row.amount = { ...row.amount, text: dose };
    }
  }
}

type PetLabel = Pick<LabelImageCandidate, "formula" | "formulaComplete" | "issues">;

/** A pet image's answer as its label prints it; any other label's answer is returned untouched. */
export function readPetImage<Label extends PetLabel>(
  label: Label,
  formats: readonly LabelFormatId[] | undefined,
): Label {
  const { formula } = label;
  if (!readsPetServing(formats) || !formula) {
    return label;
  }
  const read = { ...label, formula: { ...formula, servingSize: servingOf(formula) } };
  if (dosedWithoutTotal(read)) {
    read.formulaComplete = true;
    read.issues = label.issues.filter((issue) => issue.code !== "FORMULA_MISSING");
  }
  return read;
}

/** The serving, when the answer kept it only as its one column's heading ("Each Soft Chew Contains:"). */
function servingOf(formula: Formula): Formula["servingSize"] {
  const [column, ...others] = formula.columns;
  const evidence = column?.heading?.text ?? "";
  const text = formula.servingSize || others.length ? null : petServingIn(evidence);
  return text ? { text, evidence } : formula.servingSize;
}

const NAMED_BLEND = /\bblend\s+of\b/i;

/**
 * KAN-341 2026-12-30 (Herbsmith B07MGKJX5Q): the image prints the serving, every active ingredient with its amount and
 * a line naming their blend; it was reported as no formula because the blend's own total is not printed. An answer
 * without that line stays incomplete: 12 of 1,236 retained answers were cropped panels or "Key ingredients" pictures.
 */
function dosedWithoutTotal({ formula, formulaComplete, issues }: PetLabel): boolean {
  const rows = formula?.columns.flatMap((column) => column.rows) ?? [];
  const dosed = rows.filter((row) => row.kind !== "group_header");
  const named = rows.some((row) => row.kind === "group_header" && NAMED_BLEND.test(row.name.text));
  return (
    !formulaComplete &&
    !!formula?.servingSize &&
    named &&
    dosed.length > 1 &&
    dosed.every((row) => row.amount && row.amountStatus === "printed") &&
    issues.every((issue) => ["FORMULA_MISSING", "INGREDIENTS_MISSING"].includes(issue.code))
  );
}
