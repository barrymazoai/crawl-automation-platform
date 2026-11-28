import { amazonLabelFormats, columnRole, keywordPolicyFor } from "@crawl-automation/v3-contracts";
import { describe, expect, it } from "vitest";
import { screenKeywords } from "../../keywords/keyword-screen.js";
import { image, observation } from "../../testing/vision-fixture.js";
import { transcriptCandidate } from "./label-transcript-candidate.js";
import { labelTranscriptPromptFor, labelTranscriptWireSchema } from "./label-transcript-wire.js";

/**
 * KAN-301 (owner 2026-11-27): amazon.fr and amazon.it labels read in their own food-supplement formats, on the tables
 * real gallery images printed on 2026-11-27 (docs/plans/KAN-301-fr-it-research.md §3). The copy keeps French and
 * Italian; translating is a later step.
 */

const FRANCE = amazonLabelFormats("amazon-fr");
const ITALY = amazonLabelFormats("amazon-it");
const policy = { allowNoOtherIngredientsSection: true };
const row = (...cells: string[]) => ({ cells, indent: 0, bold: false });
const panel = (
  heading: string | null,
  lines: { serving: string[]; headers: string[] },
  rows: string[][],
) => ({
  heading,
  servingLines: lines.serving,
  columnHeaders: lines.headers,
  rows: rows.map((cells) => row(...cells)),
  footnotes: [],
});
const wire = (panels: unknown[], other: { heading: string; list: string } | null = null) =>
  labelTranscriptWireSchema.parse({
    codec: "label-visual-wire/4",
    panels,
    otherIngredientsHeading: other?.heading ?? null,
    otherIngredients: other?.list ?? null,
    otherIngredientsState: other ? "present" : "not_fully_visible",
    wholeLabelVisible: false,
    issues: [],
  });
type Built = ReturnType<typeof transcriptCandidate>;
type Candidate = Exclude<Built, { reason: string }>["candidate"];
const text = (field: { text: string } | null | undefined) => field?.text ?? null;
const summary = (candidate: Candidate) => ({
  serving: text(candidate.formula?.servingSize),
  heading: text(candidate.formula?.columns[0]?.heading),
  rows: (candidate.formula?.columns[0]?.rows ?? []).map((each) => [
    each.kind,
    each.name.text,
    text(each.amount),
    text(each.dailyValue),
  ]),
  otherHeading: text(candidate.otherIngredients?.heading),
  other: text(candidate.otherIngredients?.items[0]),
});
const read = (built: Built) => ("reason" in built ? built.reason : summary(built.candidate));

describe("amazon.fr: French food-supplement labels", () => {
  it("is read in the US, UK and French formats, and the copy keeps French and prefers English", () => {
    expect(FRANCE).toEqual(["us-facts/1", "in-nutritional-information/3", "fr-food-supplement/1"]);
    const prompt = labelTranscriptPromptFor(FRANCE);
    expect(prompt).toContain("exactly as printed in French: never translate");
    expect(prompt).toContain("otherwise the French (FR) section only");
    expect(labelTranscriptPromptFor(amazonLabelFormats("amazon-es"))).not.toContain("French (FR)");
  });

  it("reads Novoma's Informations nutritionnelles by its DJR and AR headers, with the serving and Ingrédients", () => {
    const table = panel(
      null,
      {
        serving: ["Conseils d'utilisation : Prendre 3 gélules par jour avec un verre d'eau."],
        headers: ["Informations nutritionnelles", "DJR* 3 gélules", "AR**"],
      },
      [
        ["Magnésium", "300 mg", "80%"],
        ["Taurine", "120 mg", ""],
        ["Vitamine B6 bioactive", "2,8 mg", "200%"],
        ["*Dose Journalière Recommandée", "", ""],
        ["**Apports de Référence", "", ""],
      ],
    );
    const ingredients =
      "Bisglycinate de magnésium, capsule végétale (agent d'enrobage : hydroxypropylméthylcellulose), taurine, amidon de riz, vitamine B6 (pyridoxal-5-phosphate).";
    expect(
      read(
        transcriptCandidate(
          wire([table], { heading: "Ingrédients :", list: ingredients }),
          policy,
          FRANCE,
        ),
      ),
    ).toEqual({
      serving: "3 gélules",
      heading: "DJR* 3 gélules",
      rows: [
        ["nutrient", "Magnésium", "300 mg", "80%"],
        ["nutrient", "Taurine", "120 mg", null],
        ["nutrient", "Vitamine B6 bioactive", "2,8 mg", "200%"],
      ],
      otherHeading: "Ingrédients :",
      other: ingredients,
    });
  });

  it("reads Granions' Actif | Teneur table and its Composition pour … serving line", () => {
    const table = panel(
      null,
      { serving: ["Composition pour 1 gomme / jour"], headers: ["Actif", "Teneur"] },
      [["Mélatonine", "1,9 mg"]],
    );
    expect(read(transcriptCandidate(wire([table]), policy, FRANCE))).toMatchObject({
      serving: "pour 1 gomme / jour",
      heading: "Teneur",
      rows: [["nutrient", "Mélatonine", "1,9 mg", null]],
    });
  });

  it("never reads Alvityl's % DJM (France's maximum daily dose) as a daily value", () => {
    expect(columnRole("% DJM*", FRANCE)).toBeNull();
    expect(columnRole("% VNR**", FRANCE)).toMatchObject({ role: "daily_value", basis: "eu_nrv" });
    expect(columnRole("Arôme", FRANCE)).toBeNull();
    const table = panel(
      null,
      {
        serving: [],
        headers: ["Ingrédients actifs (pour 1 comprimé)", "% DJM*", "Pour 1 comprimé", "% VNR**"],
      },
      [
        ["Magnésium", "100%", "300 mg", "80%"],
        ["Vitamine B6", "100%", "2 mg", "142%"],
      ],
    );
    expect(read(transcriptCandidate(wire([table]), policy, FRANCE))).toMatchObject({
      heading: "Pour 1 comprimé",
      rows: [
        ["nutrient", "Magnésium", "300 mg", "80%"],
        ["nutrient", "Vitamine B6", "2 mg", "142%"],
      ],
    });
  });
});

describe("amazon.it: Italian food-supplement labels", () => {
  it("is read in the US, UK and Italian formats, and the copy keeps Italian and prefers English", () => {
    expect(ITALY).toEqual(["us-facts/1", "in-nutritional-information/3", "it-food-supplement/1"]);
    const prompt = labelTranscriptPromptFor(ITALY);
    expect(prompt).toContain("exactly as printed in Italian: never translate");
    expect(prompt).toContain("otherwise the Italian (IT) section only");
  });

  it("reads Lactoflorene's Contenuti medi table without its group headings (FERMENTI LATTICI, MINERALI, VITAMINE)", () => {
    const table = panel(
      null,
      {
        serving: [],
        headers: [
          "CONTENUTI MEDI",
          "per dose giornaliera (2 flaconcini)",
          "VNR*% per dose giornaliera",
        ],
      },
      [
        ["FERMENTI LATTICI", "", ""],
        ["Lactobacillus acidophilus, LA-5®", "1 mld UFC**", ""],
        ["MINERALI", "", ""],
        ["Zinco", "4,0 mg", "40,0 %"],
        ["VITAMINE", "", ""],
        ["Niacina", "10,8 mg", "67,5 %"],
        ["Vitamina B12", "0,6 µg", "24,0 %"],
        ["* Valori nutritivi di riferimento", "", ""],
        ["** Miliardi di Unità Formanti Colonia", "", ""],
      ],
    );
    const ingredienti =
      "Nel tappo separatore: destrina di mais idrolizzata; LA-5® (Lactobacillus acidophilus DSM13241 con maltodestrina).";
    expect(
      read(
        transcriptCandidate(
          wire([table], { heading: "Ingredienti:", list: ingredienti }),
          policy,
          ITALY,
        ),
      ),
    ).toEqual({
      serving: null,
      heading: "per dose giornaliera (2 flaconcini)",
      rows: [
        ["nutrient", "Lactobacillus acidophilus, LA-5®", "1 mld UFC", "**"],
        ["nutrient", "Zinco", "4,0 mg", "40,0 %"],
        ["nutrient", "Niacina", "10,8 mg", "67,5 %"],
        ["nutrient", "Vitamina B12", "0,6 µg", "24,0 %"],
      ],
      otherHeading: "Ingredienti:",
      other: ingredienti,
    });
  });

  it("keeps LongLife's whole plant-extract description and its 1-2 capsule serving as printed", () => {
    const table = panel(
      "Informazioni Prodotto",
      {
        serving: [
          "Dose Giornaliera: 1-2 Capsule da 0,595 g Cad.",
          "Dosi Giornaliere Per Confezione: 60-30",
          "UNA (1) CAPSULA CONTIENE",
        ],
        headers: [],
      },
      [
        [
          "KSM-66 Ashwagandha® radice* (Withania somnifera L. Dunal.) estratto (12:1) secco idroalcolico titolato 5% (15mg) withanolidi (metodo HPLC)",
          "300 mg",
        ],
      ],
    );
    expect(read(transcriptCandidate(wire([table]), policy, ITALY))).toMatchObject({
      serving: "1-2 Capsule da 0,595 g Cad.",
      rows: [
        [
          "nutrient",
          "KSM-66 Ashwagandha® radice* (Withania somnifera L. Dunal.) estratto (12:1) secco idroalcolico titolato 5% (15mg) withanolidi (metodo HPLC)",
          "300 mg",
          null,
        ],
      ],
    });
  });

  it.each([
    // Enervit B0D17R9PXY (KAN-301 trial, 2026-11-28) printed its directions as a sentence.
    [
      "MODO D'USO. Si consiglia l'assunzione di 1 barretta al giorno. Il prodotto va consumato",
      "1 barretta",
    ],
    ["Modalità d'uso: si consiglia di assumere 2 compresse al giorno", "2 compresse"],
    // Directions without a dose give no serving and never become a row.
    ["Modo d'uso: sciogliere in acqua", null],
  ])("reads only the dose of Italian directions: %s", (line, serving) => {
    const table = panel("Informazioni Prodotto", { serving: [line], headers: [] }, [
      ["Vitamina C", "80 mg"],
    ]);
    expect(read(transcriptCandidate(wire([table]), policy, ITALY))).toMatchObject({
      serving,
      rows: [["nutrient", "Vitamina C", "80 mg", null]],
    });
  });

  it("keeps LongLife's serving when the directions also name one", () => {
    const table = panel(
      "Informazioni Prodotto",
      {
        serving: [
          "Dose Giornaliera: 1-2 Capsule da 0,595 g Cad.",
          "Modo d'uso: 1 capsula al giorno",
        ],
        headers: [],
      },
      [
        [
          "KSM-66 Ashwagandha® radice* (Withania somnifera L. Dunal.) estratto (12:1) secco idroalcolico titolato 5% (15mg) withanolidi (metodo HPLC)",
          "300 mg",
        ],
      ],
    );
    expect(read(transcriptCandidate(wire([table]), policy, ITALY))).toMatchObject({
      serving: "1-2 Capsule da 0,595 g Cad.",
      rows: [
        [
          "nutrient",
          "KSM-66 Ashwagandha® radice* (Withania somnifera L. Dunal.) estratto (12:1) secco idroalcolico titolato 5% (15mg) withanolidi (metodo HPLC)",
          "300 mg",
          null,
        ],
      ],
    });
  });
});

describe("French and Italian label images are selected by their own words (KAN-301, 125 OCR texts of 2026-11-27)", () => {
  const screen = (text: string, formats: typeof FRANCE) =>
    screenKeywords(
      { observation, image, ocrOperationId: "ocr-1", text },
      keywordPolicyFor(formats),
    );

  it("selects the French panels the UK and Spanish words missed (1 of 9 products before, 9 of 9 now)", () => {
    // Novoma B07DFTD7BW, Juvamine B00YC3UHJU and Alvityl B0D41PSFKJ as the production OCR read them.
    expect(
      screen("Ingrédients : Bisglycinate de magnésium, capsule végétale", FRANCE).matchedKeywords,
    ).toEqual(["Ingrédients"]);
    expect(
      screen("CONSEILS D'UTILISATION PROGRAMME D'ENTRETIEN : Prendre 2 gélules par jour", FRANCE)
        .status,
    ).toBe("matched");
    expect(
      screen("INGRÉDIENTS ACTIFS (POUR 1 COMPRIMÉ) % DJM % VNR Magnésium 100% 300 mg 80%", FRANCE)
        .matchedKeywords,
    ).toEqual(["Ingrédients", "VNR"]);
    // A marketing image that only names the product category is not a label.
    expect(screen("COMPLÉMENT ALIMENTAIRE À BASE DE VITAMINES ET MINÉRAUX", FRANCE).status).toBe(
      "not_matched",
    );
    expect(
      screen("Ingrédients : Bisglycinate de magnésium", amazonLabelFormats("amazon-es")).status,
    ).toBe("not_matched");
  });

  it("selects the Italian panels, a probiotic's UFC line included (2 of 9 products before, 7 of 9 now)", () => {
    // Yovis B0D7PTBK2G: the OCR split "CONTENUTI MEDI" around the serving, but printed UFC.
    expect(
      screen("CONTENUTI 1 BUSTINA (1,5g) MEDI S. thermophilus (LMG P-21908) 50 X 109 UFC*", ITALY)
        .matchedKeywords,
    ).toEqual(["UFC"]);
    expect(
      screen("Modalità d'uso: si consiglia di assumere 1 compressa al giorno", ITALY).status,
    ).toBe("matched");
    expect(
      screen("INTEGRATORE ALIMENTARE. LEGGERE ATTENTAMENTE LE AVVERTENZE.", ITALY).status,
    ).toBe("not_matched");
  });
});
