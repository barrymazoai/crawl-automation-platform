import { splitLabelIngredients } from "@crawl-automation/v3-contracts";
import { describe, expect, it } from "vitest";
import { splitIngredientTail } from "./ingredient-tail.js";

// KAN-301 trial 2026-11-28, copied from the real labels.
const ENERVIT =
  "Edulcorante: maltitoli – Proteine del latte (28,4%) - Copertura di cioccolato fondente con edulcorante (23%) " +
  "(pasta di cacao, edulcorante: maltitoli, burro di cacao, emulsionante: lecitina (da soia), aroma naturale di " +
  "vaniglia) – Umidificanti: glicerolo, sorbitoli – Cacao magro (3%) – Fibra di acacia (1,5%) – Olio di girasole – " +
  "Cacao (1,2%) – Burro di karitè – Aroma naturale – Fave di cacao (0,5%) – Emulsionante: lecitine. Può contenere " +
  "tracce di soia, frutta a guscio, arachidi, semi di sesamo.";

describe("EU ingredient lists (KAN-301, 2026-11-28)", () => {
  it("ends an Italian list at «Può contenere» and splits it at its spaced dashes (Enervit B0D17R9PXY)", () => {
    const tail = splitIngredientTail(ENERVIT);
    expect(tail.allergen?.text).toBe(
      "Può contenere tracce di soia, frutta a guscio, arachidi, semi di sesamo.",
    );
    expect(splitLabelIngredients(tail.ingredient?.text ?? "")).toEqual([
      "Edulcorante: maltitoli",
      "Proteine del latte (28,4%)",
      "Copertura di cioccolato fondente con edulcorante (23%) (pasta di cacao, edulcorante: maltitoli, burro di " +
        "cacao, emulsionante: lecitina (da soia), aroma naturale di vaniglia)",
      "Umidificanti: glicerolo",
      "sorbitoli",
      "Cacao magro (3%)",
      "Fibra di acacia (1,5%)",
      "Olio di girasole",
      "Cacao (1,2%)",
      "Burro di karitè",
      "Aroma naturale",
      "Fave di cacao (0,5%)",
      "Emulsionante: lecitine.",
    ]);
  });

  it.each([
    [
      "fr",
      "Maltodextrine, arôme naturel. Peut contenir des traces de lait.",
      "Peut contenir des traces de lait.",
    ],
    [
      "de",
      "Maltodextrin, Aroma. Kann Spuren von Milch enthalten.",
      "Kann Spuren von Milch enthalten.",
    ],
    [
      "es",
      "Maltodextrina, aroma. Puede contener trazas de leche.",
      "Puede contener trazas de leche.",
    ],
    ["en", "Maltodextrin, flavouring. May contain traces of milk.", "May contain traces of milk."],
  ])("ends a %s list at its «may contain» sentence", (_, text, allergen) => {
    expect(splitIngredientTail(text).allergen?.text).toBe(allergen);
  });

  it("keeps decimal and thousands commas inside an item (Doppelherz B00FKUQA22)", () => {
    expect(
      splitLabelIngredients("L-Arginin 83,3 %, Gelatine (Rind), Füllstoff Dicalciumphosphat"),
    ).toEqual(["L-Arginin 83,3 %", "Gelatine (Rind)", "Füllstoff Dicalciumphosphat"]);
    expect(splitLabelIngredients("Vitamin C 1,000 mg, Zinc")).toEqual([
      "Vitamin C 1,000 mg",
      "Zinc",
    ]);
  });

  it("splits a comma-free list at spaced hyphens (Enervit B00012NPSG)", () => {
    expect(
      splitLabelIngredients(
        "FRUTTOSIO (31,5%) - DESTROSIO (28,1%) - ACIDIFICANTE: ACIDO CITRICO - SCIROPPO DI GLUCO- SIO-FRUTTOSIO",
      ),
    ).toEqual([
      "FRUTTOSIO (31,5%)",
      "DESTROSIO (28,1%)",
      "ACIDIFICANTE: ACIDO CITRICO",
      "SCIROPPO DI GLUCO- SIO-FRUTTOSIO",
    ]);
    // A hyphen before a bracket joins the bracket to its item (Enervit B0F1YNT1KY, 2026-11-28).
    expect(
      splitLabelIngredients(
        "MALTODESTRINA - AROMA NATURALE - VITAMINA E - (ACETATO DI D-ALFA-TOCOFERILE).",
      ),
    ).toEqual(["MALTODESTRINA", "AROMA NATURALE", "VITAMINA E - (ACETATO DI D-ALFA-TOCOFERILE)."]);
    // With commas between items, spaced hyphens stay inside an item.
    expect(
      splitLabelIngredients("Vitamin C - Ascorbic Acid, Zinc - Citrate, Iron - Fumarate"),
    ).toEqual(["Vitamin C - Ascorbic Acid", "Zinc - Citrate", "Iron - Fumarate"]);
  });

  it("leaves a single spaced dash and unspaced hyphens alone", () => {
    expect(splitLabelIngredients("Magnesium – as citrate, L-Leucine, Beta-Alanine")).toEqual([
      "Magnesium – as citrate",
      "L-Leucine",
      "Beta-Alanine",
    ]);
  });
});
