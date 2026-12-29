import { expect, it } from "vitest";
import type { MarketplaceProduct } from "./marketplace-model.js";
import { petField } from "./pet-flag.js";

const product = (title: string, detailsHtml: string | null, commerce: Record<string, unknown>) =>
  ({
    product: { title, detailsHtml },
    history: { metrics: { extras: { commerce } } },
  }) as unknown as MarketplaceProduct;
const PETS = { department: "Pet Supplies" };

it("marks a pet department's product by the animal its title or description names", () => {
  expect(petField(product("Joint Rescue Dog Chew", null, PETS))).toEqual({ isPet: true });
  expect(petField(product("Dog Allergy Chews", null, PETS))).toEqual({ isPet: true });
  expect(petField(product("Multivitamin for Doodle Breeds", null, PETS))).toEqual({ isPet: true });
  const details = "<div><style>.a{}</style><ul><li>Formulated for all dog breeds</li></ul></div>";
  expect(petField(product("Joint & Immunity Support", details, PETS))).toEqual({ isPet: true });
  expect(petField(product("Human-Grade Bone Broth for Cats", null, PETS))).toEqual({ isPet: true });
});

it("says false for people's products Amazon files or ranks under Pet Supplies", () => {
  const keepAway =
    "<p>Keep out of the reach of children and pets. Keep away from children, pets and heat.</p><p>Safe for kids and pets</p>";
  expect(petField(product("Royal Cat's Claw", keepAway, PETS))).toEqual({ isPet: false });
  expect(petField(product("Peak EPA 1000 mg", null, PETS))).toEqual({ isPet: false });
  expect(petField(product("Omega for Dogs and Humans", null, PETS))).toEqual({ isPet: false });
  const ranked = { department: "Health & Household", salesRank: { category: "Pet Supplies" } };
  expect(petField(product("Royal Cat's Claw", null, ranked))).toEqual({ isPet: false });
});

it("sends nothing outside Pet Supplies", () => {
  expect(petField(product("Vitamin C", null, { department: "Health & Household" }))).toEqual({});
  expect(petField(product("Dog Vitamin", null, {}))).toEqual({});
});
