import type { LabelFormat } from "./label-formats.js";

/**
 * amazon.com pet supplements, 2026-12-29 (1,229 retained copies of 1,645 products): a "Product Facts" label prints no
 * Serving Size. The amounts' basis is named beside the panel: "Active Ingredients per 2 Soft Chews (6 g):", "PER CHEW
 * (3.5G) | SERVINGS PER CONTAINER: 90", "Ingredients – Each Soft Chew Contains:", "Guaranteed Analysis per Scoop
 * (2.6g)". Read as the serving, as printed. A basis that is a whole pack ("per jar") or a body weight ("per 25 lbs") is
 * no serving, so the serving stays empty.
 */
const LEAD =
  "^[*†\\s]*(?:(?:key\\s+|clean\\s+)?(?:active\\s+)?ingredients?|guaranteed\\s+analysis|maximum\\s+potency|amounts?)?[\\s:,–—-]*";
const UNIT =
  "(?:soft\\s*chews?|chews?|chewables?|tablets?|tabs?|capsules?|caplets?|gel\\s*caps?|soft\\s*gels?|scoops?|droppers?|drops?|capfuls?|pumps?|sprays?|packets?|pouch(?:es)?|sachets?|sticks?|bites?|gummies|gummy|treats?|pellets?|wafers?|biscuits?|teaspoons?|tsp|tablespoons?|tbsp|(?:fluid\\s+|fl\\.?\\s*)?(?:ounces?|oz)|ml|cc|grams?|gm|g)";
const PACK = "(?:jar|container|bottle|bag|box|tub|canister|pail|kg|lbs?|pounds?|serving)";
/** The printed basis: a unit within a few words, and no pack or body weight before it. */
const BASIS = `(?:(?!\\b${PACK}\\b)[^:;*†|]){0,30}?(?:\\b|(?<=\\d))${UNIT}\\b[^:;*†|]{0,60}?`;
/**
 * What may follow the basis: punctuation, a "Min." column header, or (after a colon) a French translation or the
 * basis converted ("per scoop: 1 scoop = 1 tablespoon = 10 g", B00O5EHQNG).
 */
const END =
  "\\s*(?:unless\\s+otherwise\\s+(?:specified|stated))?\\s*(?:[.:*†]*(?:\\s*min\\.?)?|:\\s*(?:\\/|\\d[^:=]*=).*)\\s*$";

/** A line naming the basis of the amounts, group 1 being the basis as printed. */
const PER_BASIS: readonly RegExp[] = [
  // "ACTIVE INGREDIENTS (per (2) 3.5g soft chews)", "(per three (3) 3.5 gram soft chews)", "per (Tablet):"
  new RegExp(`${LEAD}\\(\\s*per\\s+(${BASIS})\\s*\\)${END}`, "i"),
  new RegExp(`${LEAD}per\\s*:?\\s+\\(\\s*([a-z][a-z ]*)\\s*\\)${END}`, "i"),
  // "ACTIVE INGREDIENTS PER SERVING (1 oz):", "Active Ingredients per Serving (2 Droppers = 2 mL):"
  new RegExp(`${LEAD}per\\s+serving\\s*\\(\\s*(${BASIS})\\s*\\)${END}`, "i"),
  new RegExp(`${LEAD}per\\s*:?\\s+(?:each\\s+)?(${BASIS})${END}`, "i"),
  // "EACH SOFT CHEW CONTAINS", "Ingredients – Each 8 Tablets Contains:", "Inside Every 2ml Dose", "ONE SOFTGEL CONTAINS"
  new RegExp(
    `${LEAD}(?:in(?:side)?\\s+)?(?:(?:each|every)\\s+|(?=one\\b|\\d))(${BASIS})\\s+(?:contains?|provides|delivers|dose)${END}`,
    "i",
  ),
];

export const PET_PRODUCT_FACTS_1: LabelFormat = {
  keywords: ["Product Facts", "Active Ingredients", "Active Ingredient", "Inactive Ingredients", "Guaranteed Analysis"],
  columns: { amount: [], perBasis: [], dailyValue: [] },
  headerCells: [],
  skip: [],
  servings: [
    /^servings?\s*per\s*container\s*:?\s*(.*)$/i,
    /^((?:about\s+)?\d[\d,.]*)\s*servings?\s*per\s*container\s*\.?$/i,
  ],
  servingFor: [/^serving\s*size[\s:]*([^\s:].*)$/i, ...PER_BASIS],
  servingInHeading: PER_BASIS,
  preparedFrom: [],
  prompt: [
    'The label may be a pet supplement\'s "Product Facts" panel instead. Its active ingredients ("Active Ingredients", "Guaranteed Analysis") are the facts panel: transcribe them the same way. The line that says what the amounts are for ("Active Ingredients per 2 Soft Chews (6 g):", "Each Tablet Contains:", "per 1 mL") goes in "servingLines" exactly as printed, never left out. "Inactive Ingredients" are the other ingredients. Cautions, directions and feeding charts are not rows.',
  ],
};

/** The basis a printed heading names as its serving ("Active Ingredients per ml:" is "ml"); null when it names none. */
export function petServingIn(heading: string): string | null {
  const text = heading.replace(/\s+/gu, " ").trim();
  for (const rule of PER_BASIS) {
    const basis = rule.exec(text)?.[1]?.trim();
    if (basis) {
      return basis;
    }
  }
  return null;
}
