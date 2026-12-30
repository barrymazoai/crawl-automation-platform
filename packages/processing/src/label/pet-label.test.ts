import {
  US_PET_LABEL_FORMATS,
  type LabelFormatId,
  type LabelImageCandidate,
} from "@crawl-automation/v3-contracts";
import { expect, it } from "vitest";
import { keepPetDoses, petDose, readPetImage } from "./pet-label.js";

const field = (text: string) => ({ text, evidence: text });

const row = (name: string, dose: string | null, header = false) => ({
  kind: header ? "group_header" : "nutrient",
  name: field(name),
  amount: dose ? field(dose) : null,
  dailyValue: null,
  amountStatus: header ? "not_applicable" : dose ? "printed" : "unreadable",
  parentRowIndex: null,
});

/** Herbsmith B07MGKJX5Q, image 8. */
function herbsmith(changes: { blend?: string; amount?: string | null } = {}): LabelImageCandidate {
  const { blend = "Proprietary blend of ground krill, flaxseed", amount = "212mg" } = changes;
  return {
    codec: "label-extraction/1",
    formula: {
      servingSize: field("*per tsp (2.3 g)"),
      servingsPerContainer: null,
      columns: [
        {
          heading: null,
          rows: [row("L-Carnitine", "424mg"), row("Taurine", amount), row(blend, null, true)],
        },
      ],
    },
    otherIngredients: null,
    formulaComplete: false,
    ingredientsComplete: false,
    exclusions: [],
    issues: [{ code: "FORMULA_MISSING" }, { code: "INGREDIENTS_MISSING" }],
  } as unknown as LabelImageCandidate;
}

it("completes a pet formula that lacks only its blend's total", () => {
  expect(readPetImage(herbsmith(), US_PET_LABEL_FORMATS)).toMatchObject({
    formulaComplete: true,
    issues: [{ code: "INGREDIENTS_MISSING" }],
  });
});

it.each<[string, LabelImageCandidate, readonly LabelFormatId[]]>([
  ["a human label", herbsmith(), ["us-facts/1"]],
  ["a Key ingredients picture", herbsmith({ blend: "Key ingredients" }), US_PET_LABEL_FORMATS],
  ["a row without its amount", herbsmith({ amount: null }), US_PET_LABEL_FORMATS],
])("leaves %s incomplete", (_name, label, formats) => {
  expect(readPetImage(label, formats).formulaComplete).toBe(false);
});

it.each([
  ["12% 960 mg", "960 mg"],
  ["9 % 370 mg", "370 mg"],
  ["10,000 IU/kg 80 IU", "80 IU"],
  ["1.0x10^8 CFU/g 8.0x10^8 CFU", "8.0x10^8 CFU"],
  ["960 mg", null],
  ["12%", null],
  ["1.25 billion CFU/g", null],
])("the dose of %j", (amount, dose) => {
  expect(petDose(amount)).toBe(dose);
});

it("leaves a human label's amounts as printed", () => {
  const { formula } = herbsmith({ amount: "12% 960 mg" });
  const taurine = () => formula?.columns[0]?.rows[1]?.amount;
  keepPetDoses(formula, ["us-facts/1"]);
  expect(taurine()?.text).toBe("12% 960 mg");
  keepPetDoses(formula, US_PET_LABEL_FORMATS);
  expect(taurine()).toEqual({ text: "960 mg", evidence: "12% 960 mg" });
});
