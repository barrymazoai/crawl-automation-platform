import { expect, it } from "vitest";
import { amazonDocument } from "./dom.js";
import { amazonFacts, amazonFactsHtml } from "./facts.js";

const ACTIVES =
  "Active Ingredients (Per 1 Capful): 870 mg Allergi-Vet – A proprietary blend of MSM, Fish Oil, &amp; Hyaluronic Acid";

/** Liquid-Vet B07Q62TS4Z: the Ingredients section prints no amount, the product description does. */
const page = (department: string, ingredients = "MSM, Fish Oil, Citric Acid") =>
  amazonDocument(
    `<html><body><div id="wayfinding-breadcrumbs_feature_div"><a>${department}</a><a>Dogs</a></div>` +
      `<div id="important-information"><h4>Ingredients</h4><p>${ingredients}</p></div>` +
      `<div id="pqv-description">Made in our USA plant. ${ACTIVES} Directions for Use: For dogs under 20 lbs, ` +
      "dose 1/2 capful.</div></body></html>",
  );
const factsText = (document: ReturnType<typeof page>) =>
  amazonFacts(amazonFactsHtml(document)).text;

it("adds a pet product's dosed actives from its description, without the directions", () => {
  const read = factsText(page("Pet Supplies"));
  expect(read).toContain("MSM, Fish Oil, Citric Acid");
  expect(read).toContain("870 mg Allergi-Vet – A proprietary blend of MSM, Fish Oil, & Hyaluronic");
  expect(read).not.toContain("dogs under");
});

it("never reads the description of a human product, or of a page that prints its amounts", () => {
  expect(factsText(page("Health & Household"))).not.toContain("Allergi-Vet");
  expect(factsText(page("Pet Supplies", "MSM 500 mg"))).not.toContain("Allergi-Vet");
});
