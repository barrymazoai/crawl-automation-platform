import { expect, test } from "vitest";
import { petServingIn } from "./label-format-pet.js";

// Lines printed on amazon.com pet supplements, as the retained copies hold them (2026-12-29).
test.each([
  ["Active Ingredients per ml:", "ml"],
  ["Active Ingredients per ml (20 drops/ml):", "ml (20 drops/ml)"],
  ["Active Ingredients per ml: /Ingrédients actifs (par ml) :", "ml"],
  ["ACTIVE INGREDIENTS PER: 2 SOFT CHEWS", "2 SOFT CHEWS"],
  ["PER SCOOP (1/2 tbsp = 1 scoop = 6 g):", "SCOOP (1/2 tbsp = 1 scoop = 6 g)"],
  ["ACTIVE INGREDIENTS (per (2) 3.5g soft chews)", "(2) 3.5g soft chews"],
  ["Active Ingredients per (Tablet):", "Tablet"],
  ["ACTIVE INGREDIENTS PER SERVING (1 oz):", "1 oz"],
  ["ACTIVE INGREDIENTS\nPER 5 OZ.:", "5 OZ"],
  ["Ingredients – Each Soft Chew Contains:", "Soft Chew"],
  ["Active Ingredients—Each 8 Tablets Contains:", "8 Tablets"],
  ["ONE SOFTGEL CONTAINS", "ONE SOFTGEL"],
  ["Guaranteed Analysis per Soft Chew (2g): Min.", "Soft Chew (2g)"],
  ["Active Ingredients per scoop: 1 scoop = 1 tablespoon = 10 g (scoop included)", "scoop"],
  ["Active Ingredients (Per 1 Capful):", "1 Capful"],
  ["*per tsp (2.3 g)", "tsp (2.3 g)"], // B07MGKJX5Q
])("the serving of %j", (line, serving) => {
  expect(petServingIn(line)).toBe(serving);
});

test.each([
  "Active ingredients per jar:",
  "Guaranteed Analysis per Jar (120 Soft Chews):",
  "Active Ingredients Per Serving",
  "DIRECTIONS FOR USE: 1 scoop for every 25 lbs of dog body",
  "Give 1 chew per 20 lbs of body weight, daily.",
  "Calorie Content: 2.26 kcal/per chew 3017 kcal/kg",
  "Servings Per Container: 120",
  "Key ingredients",
])("no serving in %j", (line) => {
  expect(petServingIn(line)).toBeNull();
});
