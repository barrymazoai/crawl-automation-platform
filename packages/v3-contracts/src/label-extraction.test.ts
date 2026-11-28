import { expect, it } from "vitest";
import { z } from "zod";
import { LabelImageCandidateSchema, LabelTextWireSchema, assessLabelCandidate, isIngredientHeading, labelFormulaStructure, type LabelImageCandidate } from "./label-extraction.js";
import { VisionCandidateSchema } from "./vision.js";
import { gncLabelFixture } from "./label.fixture.js";
import { labelImageIntegrityCodes } from "./label-quality.js";
import { ingredientListNotAFormulaExamples } from "./label-rules/examples/ingredient-list-not-a-formula.js";
import { dailyValueOnlyRowExamples } from "./label-rules/examples/daily-value-only-row.js";
import { amountEnclosedInNameExamples } from "./label-rules/examples/amount-enclosed-in-name.js";
const assess = (c = gncLabelFixture()) => assessLabelCandidate(LabelImageCandidateSchema.parse(c));
it("accepts exact inactive heading aliases without generic inactive prose", () => {
  for (const heading of ["inactive", "INACTIVE:", "Inactive ingredient", "Inactive Ingredients:", "inactive ingredient(s):"]) {
    expect(isIngredientHeading(heading)).toBe(true);
  }
  for (const heading of ["inactive substances", "inactive: may contain milk", "inactivity"]) {
    expect(isIngredientHeading(heading)).toBe(false);
  }
});
it("reads German ingredient headings only in the EU format (KAN-243, amazon.de 2026-11-12 Reviews)", () => {
  const eu = ["us-facts/1", "in-nutritional-information/3", "eu-food-supplement/1"] as const;
  const german = ["Inhaltsstoffe:", "INHALTSSTOFFE:", "Inhaltsstoffe", "Liste der Inhaltsstoffe:", "Andere Inhaltsstoffe",
    "Inhaltsstoffe Kapsel", "Andere Zutaten:", "ANDERE ZUTATEN", "SONSTIGE ZUTATEN:", "Weitere Zutaten", "Liste der Zutaten:",
    "Zutaten (Bactoblis®-Formulierung)", "Weitere Bestandteile:", "Zutaten / Ingredienti / Ingredientes / Ingrédients",
    "Zutaten Pulver-Kapseln:\nZutaten Liquid-Kapseln:"];
  for (const heading of german) {
    expect(isIngredientHeading(heading, eu)).toBe(true);
    expect(isIngredientHeading(heading)).toBe(false);
    expect(isIngredientHeading(heading, ["us-facts/1", "in-nutritional-information/3", "in-composition/2"])).toBe(false);
  }
  for (const heading of ["Ingredienti: // Zutaten:", "Ingrediënten/Ingredienser/Składniki/Zutaten", "Ingrédients",
    "WICHTIGSTE INHALTSSTOFFE:", "Elektrolyt Kautabletten", "Überzugsmittel", "UK:",
    "Inhaltsstoffe | Tagesdosis (2 Kapseln) | %NRV*", "Inhaltsstoffe pro Tagesdosis", "Zutatenhinweis"]) {
    expect(isIngredientHeading(heading, eu)).toBe(false);
  }
  const candidate = LabelImageCandidateSchema.parse({ ...gncLabelFixture(), otherIngredients: { heading: { text: "Andere Zutaten:", evidence: "Andere Zutaten:" }, items: [{ text: "Pullulan-Kapsel", evidence: "Pullulan-Kapsel" }] } });
  expect(assessLabelCandidate(candidate).codes).toContain("LABEL.INGREDIENT_HEADING_INVALID");
  expect(assessLabelCandidate({ ...candidate, labelFormats: [...eu] }).codes).not.toContain("LABEL.INGREDIENT_HEADING_INVALID");
});
it("reads Spanish ingredient headings only in the Spanish format (KAN-243, amazon.es 2026-11-13)", () => {
  const es = ["us-facts/1", "in-nutritional-information/3", "es-food-supplement/1"] as const;
  const eu = ["us-facts/1", "in-nutritional-information/3", "eu-food-supplement/1"] as const;
  // Doctor's Best B09BVX2XS7 and Nordic Naturals B0CF5QJMFK print "Ingredientes: …" under the ES table.
  for (const heading of ["Ingredientes:", "Ingredientes", "INGREDIENTES:", "Otros ingredientes:", "Lista de ingredientes:",
    "Componentes:", "Ingredientes / Ingredients"]) {
    expect(isIngredientHeading(heading, es)).toBe(true);
    // Elsewhere only the English word of a bilingual heading is read, as before.
    const english = heading === "Ingredientes / Ingredients";
    expect(isIngredientHeading(heading)).toBe(english);
    expect(isIngredientHeading(heading, eu)).toBe(english);
  }
  for (const heading of ["Ingredientes | Dosis (2 comprimidos) | %VRN*", "Ingredientes por dosis diaria",
    "Información nutricional", "Ingredientesextra", "Advertencias relacionadas con los ingredientes:"]) {
    expect(isIngredientHeading(heading, es)).toBe(false);
  }
  const candidate = LabelImageCandidateSchema.parse({ ...gncLabelFixture(), otherIngredients: { heading: { text: "Ingredientes:", evidence: "Ingredientes:" }, items: [{ text: "Quelato de lisinato de magnesio", evidence: "Quelato de lisinato de magnesio" }] } });
  expect(assessLabelCandidate(candidate).codes).toContain("LABEL.INGREDIENT_HEADING_INVALID");
  expect(assessLabelCandidate({ ...candidate, labelFormats: [...eu] }).codes).toContain("LABEL.INGREDIENT_HEADING_INVALID");
  expect(assessLabelCandidate({ ...candidate, labelFormats: [...es] }).codes).not.toContain("LABEL.INGREDIENT_HEADING_INVALID");
});
it("reads French and Italian ingredient headings only in their own formats (KAN-301, 2026-11-27)", () => {
  const fr = ["us-facts/1", "in-nutritional-information/3", "fr-food-supplement/1"] as const;
  const it = ["us-facts/1", "in-nutritional-information/3", "it-food-supplement/1"] as const;
  const es = ["us-facts/1", "in-nutritional-information/3", "es-food-supplement/1"] as const;
  // Novoma B07DFTD7BW "Ingrédients :", Granions B0CL9M1SSF "INGRÉDIENTS".
  // Nutrimea B0HHPKPQZS "INGRÉDIENTS (pour 4 gélules)" (KAN-301 trial, 2026-11-28).
  for (const heading of ["Ingrédients :", "INGRÉDIENTS", "Autres ingrédients :", "Liste des ingrédients", "INGRÉDIENTS (pour 4 gélules)"]) {
    expect(isIngredientHeading(heading, fr)).toBe(true);
    expect(isIngredientHeading(heading)).toBe(false);
    expect(isIngredientHeading(heading, es)).toBe(false);
    expect(isIngredientHeading(heading, it)).toBe(false);
  }
  // Alvityl B0D41PSFKJ's facts table header is not the list's heading.
  for (const heading of ["INGRÉDIENTS ACTIFS (POUR 1 COMPRIMÉ)", "Ingrédients | Pour 3 gélules | % VNR*", "Ingrédientsx"]) {
    expect(isIngredientHeading(heading, fr)).toBe(false);
  }
  // Lactoflorene B084G9CCZK and LongLife B0GMQXHKCX print "Ingredienti:".
  for (const heading of ["Ingredienti:", "INGREDIENTI", "Altri ingredienti:", "Elenco degli ingredienti:"]) {
    expect(isIngredientHeading(heading, it)).toBe(true);
    expect(isIngredientHeading(heading)).toBe(false);
    expect(isIngredientHeading(heading, fr)).toBe(false);
  }
  for (const heading of ["Ingredienti | per dose giornaliera | VNR*%", "Contenuti medi", "Ingredientix"]) {
    expect(isIngredientHeading(heading, it)).toBe(false);
  }
  const candidate = LabelImageCandidateSchema.parse({ ...gncLabelFixture(), otherIngredients: { heading: { text: "Ingrédients :", evidence: "Ingrédients :" }, items: [{ text: "Bisglycinate de magnésium", evidence: "Bisglycinate de magnésium" }] } });
  expect(assessLabelCandidate(candidate).codes).toContain("LABEL.INGREDIENT_HEADING_INVALID");
  expect(assessLabelCandidate({ ...candidate, labelFormats: [...fr] }).codes).not.toContain("LABEL.INGREDIENT_HEADING_INVALID");
});
it("treats a duplicated Ingredients list as partial without rewriting the candidate", () => {
  const original = ingredientListNotAFormulaExamples.pass[1]!.subject;
  const candidate = structuredClone(original);
  const result = assessLabelCandidate(candidate);
  expect(result.status).toBe("partial");
  expect(result.codes).toEqual([]);
  expect(result.warnings).toEqual([expect.objectContaining({ code: "LABEL.FORMULA_IS_INGREDIENT_LIST" })]);
  expect(candidate).toEqual(original);
});
it("accepts a food %DV-only row and an included amount in the row name", () => {
  const original = ingredientListNotAFormulaExamples.pass[1]!.subject;
  const food = structuredClone(original);
  type ImageRows = NonNullable<LabelImageCandidate["formula"]>["columns"][number]["rows"];
  food.formula = { drugFacts: null, servingSize: { text: "2 Tbsp (30mL)", evidence: "2 Tbsp (30mL)" }, servingsPerContainer: null,
    columns: [{ heading: { text: "Amount per serving", evidence: "Amount per serving" }, rows: [...dailyValueOnlyRowExamples.pass[0]!.subject.columns[0]!.rows] as ImageRows }] };
  food.formulaComplete = true;
  expect(assessLabelCandidate(food).status).toBe("candidate");
  const sugars = structuredClone(food);
  sugars.formula!.columns[0]!.rows = [...amountEnclosedInNameExamples.pass[0]!.subject.rows] as ImageRows;
  const result = assessLabelCandidate(sugars);
  expect(result.status).toBe("candidate");
  expect(result.warnings).toEqual([expect.objectContaining({ code: "LABEL.AMOUNT_IN_NAME" })]);
  expect(sugars.formula!.columns[0]!.rows[0]!.amount).toBeNull();
});
it("keeps 3 dose-free headers, 15 numerical rows and 11 components without duplicated ingredient records", () => {
  const c = gncLabelFixture(), rows = c.formula!.columns[0]!.rows;
  expect(assess(c)).toEqual({ status: "candidate", codes: [], findings: [], warnings: [] });
  expect(rows.filter(r => r.amount)).toHaveLength(15);
  expect(rows.filter(r => r.kind === "blend_component")).toHaveLength(11);
  expect(c.otherIngredients!.items).toHaveLength(7);
  expect(rows[4]!.name.text).toBe(rows[13]!.name.text);
  expect(labelFormulaStructure(c)!.columns[0]!.rows[14]!.parentRowIndex).toBe(13);
});
it.each([4, 14, 50, null])("rejects wrong/forward/missing group parent %s", parent => {
  const c = gncLabelFixture(); c.formula!.columns[0]!.rows[14]!.parentRowIndex = parent;
  expect(assess(c).codes).toContain("LABEL.PARENT_INVALID");
});
it("cannot use an ordinary nutrient as a group or attach a non-component to a parent", () => {
  const c = gncLabelFixture(), rows = c.formula!.columns[0]!.rows;
  rows[14]!.parentRowIndex = 0; rows[0]!.parentRowIndex = 4;
  expect(assess(c).codes).toContain("LABEL.PARENT_INVALID");
});
it("does not accept a dose attached to a header", () => {
  const c = gncLabelFixture(); c.formula!.columns[0]!.rows[4]!.amount = { text: "500 mg", evidence: "500 mg" };
  expect(assess(c).codes).toContain("LABEL.HEADER_VALUE_CONFLICT");
});
it.each(["unreadable", "not_declared", "not_applicable"] as const)("does not hide missing component dose as %s under a heading", status => {
  const c = gncLabelFixture(), row = c.formula!.columns[0]!.rows[5]!;
  row.amount = null; row.amountStatus = status;
  expect(assess(c).status).toBe("review");
});
it("a printed blend total can have undisclosed individual components without invented doses", () => {
  const c = gncLabelFixture(), rows = c.formula!.columns[0]!.rows;
  Object.assign(rows[4]!, { kind: "blend_total", amount: { text: "550 mg", evidence: "550 mg" }, amountStatus: "printed" });
  for (const row of rows.slice(5, 9)) { row.amount = null; row.amountStatus = "not_declared"; }
  expect(assess(c).status).toBe("candidate");
  rows[4]!.amount = null; rows[4]!.amountStatus = "not_declared";
  expect(assess(c).codes).toContain("LABEL.AMOUNT_MISSING");
});
it("model uncertainty remains reviewable; a heading-only group and a missing serving size only warn (owner 2026-10-07)", () => {
  const c = gncLabelFixture(); c.formula!.columns[0]!.rows.splice(14); c.formula!.servingSize = null;
  c.issues.push({ code: "METADATA_CONFLICT", detail: "3 and 12" });
  const assessed = assess(c);
  expect(assessed.codes).toContain("LABEL.EVIDENCE_UNCERTAIN");
  expect(assessed.codes).not.toContain("LABEL.GROUP_EMPTY");
  expect(assessed.codes).not.toContain("LABEL.FORMULA_INCOMPLETE");
  expect(assessed.warnings.map(w => w.code)).toEqual(expect.arrayContaining(["LABEL.SERVING_SIZE_MISSING", "LABEL.GROUP_HEADING_ONLY"]));
});
it("keeps parenthesized ingredient sources and rejects top-level declarations", () => {
  const c = gncLabelFixture();
  c.otherIngredients!.items.push({ text: "colors (may contain black carrot, elderberry & beetroot concentrates)", evidence: "colors (may contain black carrot, elderberry & beetroot concentrates)" });
  expect(assess(c).codes).not.toContain("LABEL.INGREDIENT_ROLE_INVALID");
  c.otherIngredients!.items.push({ text: "Contains: Soy", evidence: "Contains: Soy" });
  expect(assess(c).codes).toContain("LABEL.INGREDIENT_ROLE_INVALID");
});
it("warns only for sole unknown serving metadata with a retained formula", () => {
  const c = gncLabelFixture();
  c.formula!.servingsPerContainer = null;
  c.issues = [{ code: "UNREADABLE", detail: "Servings per container is not visible in the supplied image." }];
  expect(assess(c)).toEqual(expect.objectContaining({ status: "candidate", codes: [], warnings: [expect.objectContaining({ code: "LABEL.SERVINGS_PER_CONTAINER_UNCERTAIN" })] }));
  c.issues = [{ code: "METADATA_CONFLICT", detail: "The image contains two labels with different servings per container: 15 and 30." }];
  expect(assess(c).codes).toContain("LABEL.EVIDENCE_UNCERTAIN");
});
it("keeps the B0012DEKUK formula when the sole ambiguity is the absent Drug Facts heading", () => {
  const c = gncLabelFixture();
  c.formula!.drugFacts = null;
  c.otherIngredients!.heading.text = "Ingredients";
  c.issues = [{ code: "AMBIGUOUS", detail: "The label uses Active Ingredients and Inactive Ingredients without a Drug Facts heading." }];
  const assessed = assess(c);
  expect(assessed.status).toBe("candidate");
  expect(assessed.codes).toEqual([]);
  expect(assessed.warnings).toEqual([expect.objectContaining({
    code: "LABEL.DRUG_FACTS_HEADING_ABSENT",
    rule: "drug-facts-heading-absence-is-a-warning",
  })]);
  c.issues = [{ code: "AMBIGUOUS", detail: "Without a Drug Facts heading, amounts are not legible." }];
  expect(assess(c).codes).toContain("LABEL.EVIDENCE_UNCERTAIN");
});
it("warns for both independent serving and Drug Facts heading omissions", () => {
  const c = gncLabelFixture();
  c.formula!.servingsPerContainer = null;
  c.issues = [
    { code: "UNREADABLE", detail: "Servings per container is not visible in the supplied image." },
    { code: "AMBIGUOUS", detail: "The label uses Active Ingredients and Inactive Ingredients without a Drug Facts heading." },
  ];
  const assessed = assess(c);
  expect(assessed.status).toBe("candidate");
  expect(assessed.warnings.map(w => w.code)).toEqual([
    "LABEL.SERVINGS_PER_CONTAINER_UNCERTAIN", "LABEL.DRUG_FACTS_HEADING_ABSENT",
  ]);
  c.issues.push({ code: "AMBIGUOUS", detail: "The active amount is unclear." });
  expect(assess(c).codes).toContain("LABEL.EVIDENCE_UNCERTAIN");
});
it("partial sections cannot bypass bad doses", () => {
  const c = gncLabelFixture(); c.otherIngredients = null; c.formula!.columns[0]!.rows = [c.formula!.columns[0]!.rows[0]!];
  c.ingredientsComplete = false;
  expect(assess(c).status).toBe("partial");
  c.formula!.columns[0]!.rows[0]!.amount = null;
  expect(assess(c).status).toBe("review");
});
it("new codec is strict, independently serializable, and not accepted as a legacy image result", () => {
  expect(VisionCandidateSchema.safeParse(gncLabelFixture()).success).toBe(false);
  expect(LabelImageCandidateSchema.safeParse({ ...gncLabelFixture(), codec: "vision-candidate/1" }).success).toBe(false);
  const schema = JSON.stringify(z.toJSONSchema(LabelTextWireSchema));
  expect(schema).toContain('"parentRowIndex"'); expect(schema).not.toContain('"start"');
});
it("blank fields, nonexistent complete sections, and allergen headings cannot count as ingredients", () => {
  const c = gncLabelFixture(); c.otherIngredients!.heading.text = "Contains:";
  expect(assess(c).codes).toContain("LABEL.INGREDIENT_HEADING_INVALID");
  for (const bad of ["Amount Per Serving", "Supplement Facts", "% Daily Value", "May contain milk"]) { c.otherIngredients!.heading.text = bad; expect(assess(c).codes).toContain("LABEL.INGREDIENT_HEADING_INVALID"); }
  for (const ok of ["Ingredients:", "Inactive Ingredients", "Other Ingredients (Capsule):", "Capsule ingredients:; Other ingredients:", "Oher Ingredients:", "Non-medicinal ingredients", "Zutaten:", "ZUTATEN", "Zutatenliste:"]) { c.otherIngredients!.heading.text = ok; expect(assess(c).codes).not.toContain("LABEL.INGREDIENT_HEADING_INVALID"); }
  c.formula = null; expect(assess(c).codes).toContain("LABEL.COMPLETENESS_CONFLICT");
  c.otherIngredients!.items[0]!.text = " "; expect(LabelImageCandidateSchema.safeParse(c).success).toBe(false);
});
it.each([
  ["Turmeric root extract (95% curcuminoids)", "500 mg", false],
  ["Green Tea Extract (std. to 50% EGCG)", null, false],
  ["Organic Kale (leaf), Standardized to 1% Nitrate", null, false],
  ["Linolenic Acid (Omega 3) 31-36%", "31-36%", false],
  ["Eicosapentaenoic acid (EPA) 18%", "18% equal to 180 mg", false],
  ["90% Whey", null, true],
  ["EPA 18%", null, true],
  ["EPA 18%", "20%", true],
] as const)("a component percentage is a dose only as its share of the blend: %s / %s", (evidence, amount, conflict) => {
  const c = gncLabelFixture(), row = c.formula!.columns[0]!.rows[5]!;
  row.name.evidence = evidence;
  row.amount = amount ? { text: amount, evidence: amount } : null;
  row.amountStatus = amount ? "printed" : "not_declared";
  const codes = labelImageIntegrityCodes(LabelImageCandidateSchema.parse(c));
  expect(codes.includes("LABEL.AMOUNT_EVIDENCE_CONFLICT")).toBe(conflict);
});
