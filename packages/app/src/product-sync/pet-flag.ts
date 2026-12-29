import { pageText } from "@crawl-automation/channels-core";
import { objectFields } from "./marketplace-attributes.js";
import type { MarketplaceProduct } from "./marketplace-model.js";

const PET_DEPARTMENT = "Pet Supplies";
/** "for Dogs and Humans"; "human grade" food is still a pet's. */
const FOR_PEOPLE = /\b(?:humans?(?![\s-]*(?:grade|quality))|people)\b/iu;
const ANIMAL =
  /(?<![\p{L}\p{N}])(?:dogs?|pupp(?:y|ies)|cats?|kittens?|felines?|canines?|k-?9|equines?|horses?|pets?|livestock|breeds?|veterinar(?:y|ians?)|perros?|gatos?|mascotas?)(?![\p{L}\p{N}])/iu;
/** Words that hold an animal's name without being for one; Supply Smart's own guess removes the same ones. */
const NOT_ANIMAL = new RegExp(
  [
    // Amazon files these people's herbs under Pet Supplies: "Royal Cat's Claw" (B0027E6O16)
    "cat[\\W_]?s?[\\W_]+claws?",
    "u[ñn]a de gato",
    "horse[\\W_]*(?:ches?t?nuts?|tails?|radish|gram|power)",
    "(?:iron|trojan|golden|white)[\\W_]*horse",
    "dog[\\W_]*(?:wood|rose|days)",
    "(?:hot|big|under|singing)[\\W_]*dogs?",
    "charley[\\W_]*horses?",
    "(?:cat|dog)[\\W_]*fish",
    "cat[\\W_]*eyes?",
    // "Keep out of reach of children and pets"
    "(?:free from|no|contains?|without|away from|out of reach of)(?: \\w+){0,4} (?:pets?|dogs?|cats?)",
    "(?:pets?|dogs?|cats?)[\\W_]*(?:hair|dander|friendly)",
    "pet (?:bottles?|jars?|plastic)",
    "\\d+ ?ml pet(?! \\w)",
  ].join("|"),
  "giu",
);
const namesAnimal = (text: string) =>
  ANIMAL.test(text.replace(/\s+/gu, " ").replace(NOT_ANIMAL, " "));

/**
 * Supply Smart's `isPet` (owner 2026-12-29: a product is for people or for animals, nothing finer). Only a product
 * Amazon files or ranks under Pet Supplies gets the field; everything else is left to Supply Smart's own guess.
 *
 * The department alone is not enough: Amazon files people's products there too (Cat's Claw, Wiley's Finest Peak EPA,
 * AdvoCare CorePlex). So the title, bullets or description must name an animal. When none does, or the title says it
 * is for people, `false` is sent rather than nothing, since Supply Smart would guess "pet" from the department.
 */
export function petField(product: MarketplaceProduct): { isPet?: boolean } {
  const commerce = objectFields(objectFields(product.history?.metrics.extras)["commerce"]);
  const departments = [commerce["department"], objectFields(commerce["salesRank"])["category"]];
  if (!departments.includes(PET_DEPARTMENT)) {
    return {};
  }
  const title = product.product?.title ?? "";
  const details = product.product?.detailsHtml;
  return {
    isPet:
      !FOR_PEOPLE.test(title) &&
      (namesAnimal(title) || (!!details && namesAnimal(pageText(details)))),
  };
}
