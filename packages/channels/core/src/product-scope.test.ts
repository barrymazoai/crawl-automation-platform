import { describe, expect, it } from "vitest";
import { jsonLdBreadcrumbs, labelNeverReadPath, nonSupplementPath } from "./product-scope.js";

describe("store categories (owner 2026-10-08)", () => {
  it("reads a JSON-LD breadcrumb in position order and skips blocks that do not parse", () => {
    const list = {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 2, name: "Equipment & Accessories" },
        { "@type": "ListItem", position: 1, item: { name: "Shop" } },
      ],
    };
    expect(jsonLdBreadcrumbs(["{ broken", JSON.stringify({ "@graph": [list] })])).toEqual([
      "Shop",
      "Equipment & Accessories",
    ]);
    expect(jsonLdBreadcrumbs([JSON.stringify({ "@type": "Product" })])).toEqual([]);
  });

  it("applies only when one breadcrumb name is a category the channel files outside supplements", () => {
    const outside = ["Baby Products", "Beauty & Personal Care"];
    expect(nonSupplementPath(["Baby Products", "Diapering"], outside)).toEqual([
      "Baby Products",
      "Diapering",
    ]);
    expect(
      nonSupplementPath(["Health & Household", "Vitamins, Minerals & Supplements"], outside),
    ).toBeNull();
    expect(nonSupplementPath(undefined, outside)).toBeNull();
    expect(nonSupplementPath(["Baby Products"], undefined)).toBeNull();
  });
  it("compares a layered Shopify product type by its top level (Womaness Let's Neck, 2026-10-22)", () => {
    const outside = ["Neck and Decollete cream", "Eye Cream"];
    const neck =
      "Neck and Decollete cream > Cooling Rollerball Applicator > Tightening & Firming Neck Serum";
    expect(nonSupplementPath([neck], outside)).toEqual([neck]);
    expect(
      nonSupplementPath(["Eye Cream > Smoothing and Brightening > Hydrating"], outside),
    ).toEqual(["Eye Cream > Smoothing and Brightening > Hydrating"]);
    expect(nonSupplementPath(["Supplement > Neck and Decollete cream"], outside)).toBeNull();
  });

  it("never reads a label filed under a named pet category, except what it is told to read (KAN-341)", () => {
    const pets = {
      name: "Pet Supplies",
      nonSupplementCategories: [],
      labelFormats: [],
      labelNeverRead: { categories: ["Food", "Ear Care"], except: ["Food Toppers"] },
    };
    const ears = ["Pet Supplies", "Dogs", "Health Supplies", "Ear Care"];
    expect(labelNeverReadPath(ears, pets)).toEqual(ears);
    expect(labelNeverReadPath(["Pet Supplies", "Dogs", "Food", "Dry"], pets)).not.toBeNull();
    for (const read of [
      ["Pet Supplies", "Dogs", "Food", "Food Toppers"],
      ["Pet Supplies", "Dogs", "Treats"],
      ["Pet Supplies", "Dogs", "Health Supplies", "Supplements & Vitamins"],
      undefined,
    ]) {
      expect(labelNeverReadPath(read, pets)).toBeNull();
    }
  });
});
