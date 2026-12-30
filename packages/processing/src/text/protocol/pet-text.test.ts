import { US_PET_LABEL_FORMATS, type LabelFormatId } from "@crawl-automation/v3-contracts";
import { expect, it } from "vitest";
import { decodeLabelText } from "./label-decoder.js";

type RowKind = "nutrient" | "group_header" | "blend_component";
type Printed = [name: string, amount: string | null, kind?: RowKind];

interface PageLabel {
  text: string;
  heading: string | null;
  rows: Printed[];
  other?: string[];
  ingredientsComplete: boolean;
}

const at = (line: number, text: string) => ({ fromLine: line, toLine: line, text });

const printedRow = ([name, amount, kind = "nutrient"]: Printed) => ({
  kind,
  name: at(3, name),
  amount: amount ? at(3, amount) : null,
  dailyValue: null,
  purpose: null,
  amountStatus: amount ? "printed" : "not_applicable",
  parentRowIndex: kind === "blend_component" ? 0 : null,
});

function answer(label: PageLabel): string {
  const heading = label.heading ? at(3, label.heading) : at(1, "Ingredients");
  const items = label.other?.map((item) => at(3, item));
  return JSON.stringify({
    codec: "label-extraction/1",
    formula: {
      drugFacts: null,
      servingSize: null,
      servingsPerContainer: null,
      columns: [{ heading, rows: label.rows.map(printedRow) }],
    },
    otherIngredients: items ? { heading: at(3, "Inactive Ingredients:"), items } : null,
    formulaComplete: true,
    ingredientsComplete: label.ingredientsComplete,
    exclusions: label.heading ? [{ quote: at(1, "Ingredients"), reason: "heading" }] : [],
    issues: label.ingredientsComplete ? [] : [{ code: "INGREDIENTS_MISSING", detail: "No list." }],
  });
}

/** The page text and the model's answer of a retained trial product (KAN-341, 2026-12-30). */
function read(label: PageLabel, formats?: readonly LabelFormatId[]) {
  const text = `Ingredients\n\n${label.text}`;
  return decodeLabelText({
    scope: { range: { start: 0, end: text.length } },
    text,
    response: answer(label),
    policyVersion: "label-text/6",
    formats,
  });
}

const ANIMED: PageLabel = {
  text: "Active Ingredients (Per Ounce): Vitamin C 85Mg, Selenium 1Ppm Inactive Ingredients: Brewers Dried Yeast, Corn Starch",
  heading: "Active Ingredients (Per Ounce):",
  rows: [
    ["Vitamin C", "85Mg"],
    ["Selenium", "1Ppm"],
  ],
  other: ["Brewers Dried Yeast", "Corn Starch"],
  ingredientsComplete: true,
};
const VETOQUINOL: PageLabel = {
  text: "Active ingredients: Omega-3 Fatty Acids (Flaxseed Oil and Fish Oil), 100mg; Eicosapentaenoic Acid (EPA), 11mg.",
  heading: "Active ingredients:",
  rows: [
    ["Omega-3 Fatty Acids (Flaxseed Oil and Fish Oil)", "100mg"],
    ["Eicosapentaenoic Acid (EPA)", "11mg"],
  ],
  ingredientsComplete: true,
};
const ENZYMES: PageLabel = {
  text: "Enzyme Blend: Amylase...2,025 SKB/g, Cellulase...203 CU/gm.",
  heading: null,
  rows: [
    ["Enzyme Blend", null, "group_header"],
    ["Amylase", "2,025 SKB/g", "blend_component"],
    ["Cellulase", "203 CU/gm", "blend_component"],
  ],
  ingredientsComplete: false,
};
const LUBRISYN: PageLabel = {
  text: "Hyaluronic Acid (sodium) Per teaspoon (5mL) 25 mg Per ounce (30mL) 150 mg",
  heading: null,
  rows: [["Hyaluronic Acid (sodium)", "Per teaspoon (5mL) 25 mg Per ounce (30mL) 150 mg"]],
  ingredientsComplete: true,
};

it.each([
  ["an inactive list right after the last amount (B001ODZ5BQ)", ANIMED, "candidate"],
  ["dosed actives with no list (B015WSNKV0)", VETOQUINOL, "partial"],
  ["dosed groups with no list (B002YGORPW)", ENZYMES, "candidate"],
  ["one ingredient dosed on two bases (B001JTARG8)", LUBRISYN, "partial"],
])("reads a pet page with %s; a human page stays a Review", (_name, label, status) => {
  expect(read(label, US_PET_LABEL_FORMATS)).toMatchObject({ status, codes: [] });
  expect(read(label).status).toBe("review");
});

it("keeps the first basis and its dose, quoted from the page", () => {
  const { formula } = read(LUBRISYN, US_PET_LABEL_FORMATS).candidate;
  expect(formula?.servingSize).toEqual({ text: "teaspoon (5mL)", start: 42, end: 56 });
  expect(formula?.columns[0]?.rows[0]?.amount).toEqual({ text: "25 mg", start: 57, end: 62 });
});

/** Liquid-Vet B07BD7RL8B: the page's label is one sentence, followed by Amazon's bullets. */
function readLiquidVet(formats?: readonly LabelFormatId[], bullets = "About this item") {
  const label =
    "Active ingredients (per 1 capful): 1523 mg Glucosa-Vet – a proprietary blend of Glucosamine and MSM.";
  const claim = "Contains ALL the KEY Ingredients: combining 1500 mg glucosamine PLUS MSM";
  const part = (name: string) => ({
    kind: "blend_component",
    name: at(1, name),
    amount: null,
    dailyValue: null,
    purpose: null,
    amountStatus: "not_declared",
    parentRowIndex: 0,
  });
  const total = {
    ...part("Glucosa-Vet"),
    kind: "blend_total",
    amount: at(1, "1523 mg"),
    amountStatus: "printed",
    parentRowIndex: null,
  };
  const text = `${label}\n\n${bullets}\n\n${claim}`;
  return decodeLabelText({
    scope: { range: { start: 0, end: text.length } },
    text,
    response: JSON.stringify({
      codec: "label-extraction/1",
      formula: {
        drugFacts: null,
        servingSize: at(1, "1 capful"),
        servingsPerContainer: null,
        columns: [
          {
            heading: at(1, "Active ingredients (per 1 capful)"),
            rows: [total, part("Glucosamine"), part("MSM")],
          },
        ],
      },
      otherIngredients: null,
      formulaComplete: true,
      ingredientsComplete: false,
      exclusions: [
        { quote: at(1, "a proprietary blend of"), reason: "noise" },
        { quote: at(1, "and"), reason: "noise" },
        { quote: at(3, bullets), reason: "marketing" },
        { quote: at(5, claim), reason: "marketing" },
      ],
      issues: [{ code: "INGREDIENTS_MISSING", detail: "No list." }],
    }),
    policyVersion: "label-text/6",
    formats,
  });
}

it("leaves out a blend's linking words and Amazon's bullets with a dose, for a pet page only", () => {
  const { codes, candidate } = readLiquidVet(US_PET_LABEL_FORMATS);
  expect(codes).toEqual([]);
  expect(candidate.formula?.columns[0]?.rows[0]?.amount?.text).toBe("1523 mg");
  expect(readLiquidVet().codes).toContain("LABEL.COVERAGE_UNCERTAIN");
  expect(readLiquidVet(US_PET_LABEL_FORMATS, "More facts").codes).toContain(
    "LABEL.COVERAGE_UNCERTAIN",
  );
});
