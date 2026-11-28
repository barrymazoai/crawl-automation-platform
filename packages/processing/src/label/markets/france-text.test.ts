import { amazonLabelFormats } from "@crawl-automation/v3-contracts";
import { describe, expect, it } from "vitest";
import { decodeLabelText } from "../../text/protocol/label-decoder.js";

// KAN-301 (owner 2026-11-28): amazon.fr page text as Forté Pharma prints it (wording of B07GWSVXNJ, B075R95WKB and
// B08RZK1KHH, 2026-11-28), read in the France rules.
const FRANCE = amazonLabelFormats("amazon-fr");
const SPAIN = amazonLabelFormats("amazon-es");

type Anchor = { text: string; fromLine: number; toLine: number };
const lines = (text: string) => text.split("\n");
/** Quotes `quote` on its (1-based) line of `text`. */
const at = (text: string, quote: string): Anchor => {
  const line = lines(text).findIndex((each) => each.includes(quote)) + 1;
  if (line === 0) {
    throw new Error(`not in text: ${quote}`);
  }
  return { text: quote, fromLine: line, toLine: line };
};
const row = (name: Anchor, amount: Anchor | null) => ({
  kind: "nutrient",
  name,
  amount,
  dailyValue: null,
  purpose: null,
  amountStatus: amount ? "printed" : "not_declared",
  parentRowIndex: null,
});
const answer = (fields: Record<string, unknown>) =>
  JSON.stringify({
    codec: "label-extraction/1",
    formula: null,
    otherIngredients: null,
    formulaComplete: false,
    ingredientsComplete: false,
    exclusions: [],
    issues: [],
    ...fields,
  });
const decode = (text: string, response: string, formats = FRANCE) =>
  decodeLabelText({
    scope: { range: { start: 0, end: text.length } },
    text,
    response,
    policyVersion: "label-text/6",
    formats,
  });
const summary = (decoded: ReturnType<typeof decode>) => ({
  status: decoded.status,
  codes: decoded.codes,
  rows: (decoded.candidate.formula?.columns ?? []).flatMap((column) =>
    column.rows.map((each) => [each.name.text, each.amount?.text ?? null]),
  ),
  items: decoded.candidate.otherIngredients?.items.map((item) => item.text) ?? null,
});

const POLLEN = [
  "Description du produit",
  "Ingredients (par dose journalière) : Eau purifiée, extrait aqueux de pollen (2500 mg équivalent à 500 mg de pollen), miel (2000 mg), stabilisant (gomme d'acacia).",
].join("\n");

describe("amazon.fr page text, France rules (KAN-301, 2026-11-28)", () => {
  it("reads an ingredient list read as a table as the list, its dosed items also as formula rows", () => {
    const response = answer({
      formula: {
        drugFacts: null,
        servingSize: null,
        servingsPerContainer: null,
        columns: [
          {
            heading: at(POLLEN, "Ingredients (par dose journalière)"),
            rows: [
              row(at(POLLEN, "Eau purifiée"), null),
              row(
                at(POLLEN, "extrait aqueux de pollen"),
                at(POLLEN, "2500 mg équivalent à 500 mg de pollen"),
              ),
              row(at(POLLEN, "miel"), at(POLLEN, "2000 mg")),
              row(at(POLLEN, "stabilisant (gomme d'acacia)"), null),
            ],
          },
        ],
      },
      formulaComplete: true,
      ingredientsComplete: true,
      exclusions: [{ quote: at(POLLEN, "Description du produit"), reason: "heading" }],
    });
    expect(summary(decode(POLLEN, response))).toMatchObject({
      codes: [],
      rows: [
        ["extrait aqueux de pollen", "2500 mg équivalent à 500 mg de pollen"],
        ["miel", "2000 mg"],
      ],
      items: [
        "Eau purifiée",
        "extrait aqueux de pollen (2500 mg équivalent à 500 mg de pollen)",
        "miel (2000 mg)",
        "stabilisant (gomme d'acacia)",
      ],
    });
    // Outside the France rules the same answer stays a Review.
    expect(decode(POLLEN, response, SPAIN).codes.length).toBeGreaterThan(0);
  });

  const BULLET = [
    "FORMULE 4 ACTIFS NATURELS (Complexe 4G) + VITAMINE C : Complément alimentaire énergie.",
    "Ingrédients",
    "eau purifiée, miel liquide, gelée royale lyophilisée.",
  ].join("\n");

  it("drops a store bullet read as the only, undosed formula row: the list stands alone", () => {
    const response = answer({
      formula: {
        drugFacts: null,
        servingSize: null,
        servingsPerContainer: null,
        columns: [
          {
            heading: null,
            rows: [row(at(BULLET, "FORMULE 4 ACTIFS NATURELS (Complexe 4G) + VITAMINE C"), null)],
          },
        ],
      },
      otherIngredients: {
        heading: at(BULLET, "Ingrédients"),
        items: ["eau purifiée", "miel liquide", "gelée royale lyophilisée."].map((each) =>
          at(BULLET, each),
        ),
      },
      ingredientsComplete: true,
      exclusions: [
        {
          quote: at(BULLET, ": Complément alimentaire énergie."),
          reason: "marketing",
        },
      ],
    });
    const decoded = decode(BULLET, response);
    expect(decoded.candidate.formula).toBeNull();
    expect(decoded.codes).not.toContain("LABEL.AMOUNT_MISSING");
    expect(summary(decoded).items).toEqual([
      "eau purifiée",
      "miel liquide",
      "gelée royale lyophilisée.",
    ]);
  });

  const MACA = [
    "Ingrédients",
    "Agents de charge (cellulose microcristalline), extrait de maca (Lepidium meyenii Walp.) (375), extrait de guarana (233), amidon de maïs.",
  ].join("\n");

  it("keeps a list whose actives print their dose («(375)») as the ingredient list", () => {
    const items = [
      "Agents de charge (cellulose microcristalline)",
      "extrait de maca (Lepidium meyenii Walp.) (375)",
      "extrait de guarana (233)",
      "amidon de maïs.",
    ];
    const response = answer({
      otherIngredients: {
        heading: at(MACA, "Ingrédients"),
        items: items.map((each) => at(MACA, each)),
      },
      ingredientsComplete: true,
      issues: [{ code: "FORMULA_MISSING", detail: "No facts table on the page." }],
    });
    expect(decode(MACA, response).codes).not.toContain("LABEL.INGREDIENT_ITEMS_ARE_ROWS");
  });
});
