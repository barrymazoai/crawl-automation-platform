import { US_PET_LABEL_FORMATS, type LabelTextCandidate } from "@crawl-automation/v3-contracts";
import { expect, it } from "vitest";
import { quotePetServing } from "./pet-serving.js";

const labelled = (heading: string, columns = 1): LabelTextCandidate => ({
  codec: "label-extraction/1",
  formula: {
    servingSize: null,
    servingsPerContainer: null,
    columns: Array.from({ length: columns }, () => ({
      heading: { text: heading, start: 13, end: 13 + heading.length },
      rows: [],
    })),
  },
  otherIngredients: null,
  formulaComplete: true,
  ingredientsComplete: false,
  exclusions: [],
  issues: [],
});
const serving = (candidate: LabelTextCandidate, formats = US_PET_LABEL_FORMATS) => {
  quotePetServing(candidate, formats);
  return candidate.formula?.servingSize ?? null;
};

it("quotes the serving a pet label's heading names", () => {
  const text = "2 soft chews";
  expect(serving(labelled("Active Ingredients per 2 soft chews:"))).toEqual({
    text,
    start: 36,
    end: 48,
  });
});

it("leaves people's labels, several columns and other headings alone", () => {
  expect(serving(labelled("Active Ingredients per 2 soft chews:"), ["us-facts/1"])).toBeNull();
  expect(serving(labelled("Active Ingredients per ml:", 2))).toBeNull();
  expect(serving(labelled("Amount Per Serving"))).toBeNull();
});
