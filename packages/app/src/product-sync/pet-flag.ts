import { objectFields } from "./marketplace-attributes.js";
import type { MarketplaceProduct } from "./marketplace-model.js";

const PET_DEPARTMENT = "Pet Supplies";
/** "for Dogs and Humans"; "human grade" food is still a pet's. */
const FOR_PEOPLE = /\b(?:humans?(?![\s-]*(?:grade|quality))|people)\b/iu;

/**
 * Supply Smart's `isPet` (owner 2026-12-29: a product is for people or for animals, nothing finer): true when Amazon
 * files the product under Pet Supplies. Anything else sends no field, since `false` would turn off Supply Smart's own
 * guess: another department, a page without a category, a title that says it is for people too.
 */
export function petField(product: MarketplaceProduct): { isPet?: true } {
  const commerce = objectFields(objectFields(product.history?.metrics.extras)["commerce"]);
  return commerce["department"] === PET_DEPARTMENT && !FOR_PEOPLE.test(product.product?.title ?? "")
    ? { isPet: true }
    : {};
}
