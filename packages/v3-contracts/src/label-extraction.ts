import { z } from "zod";
import { drugFactsHeading, drugActiveHeading, drugInactiveHeading } from "./label-drug.js";
import { LabelIngredientDeclarationSchema } from "./label-ingredient-declaration.js";
import { hasConfirmedNoOtherIngredients, ingredientDeclarationIncomplete } from "./label-ingredient-declaration.js";
import { assessLabelRows } from "./label-row-assessment.js";
import { acceptedEmptyCells, emptyCellRule } from "./label-rules/empty-cell.js";
import { acceptsDailyValueOnlyRow } from "./label-rules/daily-value-only-row.js";
import { acceptsAmountInName } from "./label-rules/amount-enclosed-in-name.js";
import { isIngredientListFormula, ingredientListNotAFormulaRule } from "./label-rules/ingredient-list-not-a-formula.js";
import { applyLabelRules } from "./label-rules/rule.js";
import { LabelFormatIdSchema, type LabelFormatId } from "./label-formats.js";
import { bracketedMayContainIsNotADeclarationRule } from "./label-rules/bracketed-may-contain-is-not-a-declaration.js";
import { servingsPerContainerUncertaintyIsAWarningRule } from "./label-rules/servings-per-container-uncertainty-is-a-warning.js";
import { drugFactsHeadingAbsenceIsAWarningRule } from "./label-rules/drug-facts-heading-absence-is-a-warning.js";
export { hasClosedPrintedIngredients, hasConfirmedNoOtherIngredients } from "./label-ingredient-declaration.js";

/** New opt-in extraction protocol; never reinterpret a legacy candidate as this codec. */
export const labelExtractionVersion = "label-extraction/1" as const;
export const labelValidationVersion = "label-validation/1" as const;
const content = z.string().min(1).max(20000).regex(/\S/u);
export const LabelAnchorSchema = z.strictObject({ fromLine: z.number().int().positive(), toLine: z.number().int().positive(), text: content });
export const LabelQuoteSchema = z.strictObject({ text: content, start: z.number().int().nonnegative(), end: z.number().int().positive().max(200000) });
export const LabelImageFieldSchema = z.strictObject({ text: content, evidence: content });

/** The field codec changes with the evidence medium; the formula structure does not. */
export function labelExtractionSchema<F extends z.ZodType>(field: F) {
  const row = z.strictObject({
    kind: z.enum(["nutrient", "group_header", "blend_total", "blend_component"]),
    name: field, amount: field.nullable(), dailyValue: field.nullable(),
    // Drug Facts Purpose is quoted like every other value; old rows omit this field.
    purpose: field.nullable().optional(),
    amountStatus: z.enum(["printed", "not_declared", "unreadable", "not_applicable"]),
    // Zero-based index within THIS column, not a name or a global ingredient id.
    parentRowIndex: z.number().int().nonnegative().nullable(),
  });
  // A cited Drug Facts heading opts into drug validation; absent means existing serving rules.
  return z.strictObject({ codec: z.literal(labelExtractionVersion),
    // Absent or null for Supplement/Nutrition Facts (the model's strict format sends null).
    formula: z.strictObject({ drugFacts: field.nullable().optional(), servingSize: field.nullable(), servingsPerContainer: field.nullable(),
      // KAN-243: the printed header of the column's percentage cells ("%RDA", "% Daily Value"), quoted when a label
      // format reads it; old columns omit it and their percentages are US %DV.
      columns: z.array(z.strictObject({ heading: field.nullable(), dailyValueHeading: field.nullable().optional(),
        rows: z.array(row).min(1).max(200) })).min(1).max(8),
    }).nullable(),
    otherIngredients: z.strictObject({ heading: field, items: z.array(field).min(1).max(300) }).nullable(),
    formulaComplete: z.boolean(), ingredientsComplete: z.boolean(),
    exclusions: z.array(z.strictObject({ quote: field, reason: z.enum(["heading", "footnote", "allergen", "directions", "metadata", "marketing", "noise"]) })).max(500),
    issues: z.array(z.strictObject({ code: z.enum(["UNREADABLE", "AMBIGUOUS", "FORMULA_MISSING", "INGREDIENTS_MISSING", "METADATA_CONFLICT"]), detail: z.string().min(1).max(4000) })).max(100),
  });
}
/**
 * A model's answer format never carries a column's dailyValueHeading (KAN-243): only a label format's code parse
 * quotes it, so no model setup changes.
 */
export function labelWireSchema<F extends z.ZodType>(field: F) {
  const schema = labelExtractionSchema(field);
  const formula = schema.shape.formula.unwrap();
  const column = formula.shape.columns.element;
  return schema.extend({ formula: formula.extend({
    columns: z.array(column.omit({ dailyValueHeading: true })).min(1).max(8),
  }).nullable() });
}
export const LabelTextWireSchema = labelWireSchema(LabelAnchorSchema);
/**
 * KAN-243: the label formats the decoder read a candidate in, named only when they change a label rule (a German
 * ingredient heading, see isIngredientHeading); absent, every rule is as before. Decoder-only, never in a model answer.
 */
const labelFormatsField = z.array(LabelFormatIdSchema).min(1).max(8).optional();
export const LabelTextCandidateSchema = labelExtractionSchema(LabelQuoteSchema).extend({
  /** Decoder-only provenance; never part of the model's wire answer. */
  ingredientParagraphReclassified: z.literal(true).optional(),
  labelFormats: labelFormatsField,
});
export const LabelImageCandidateSchema = labelExtractionSchema(LabelImageFieldSchema).extend({
  ingredientDeclaration: LabelIngredientDeclarationSchema.optional(),
  labelFormats: labelFormatsField,
});
export type LabelTextCandidate = z.infer<typeof LabelTextCandidateSchema>;
export type LabelImageCandidate = z.infer<typeof LabelImageCandidateSchema>;
export type LabelCandidate = LabelTextCandidate | LabelImageCandidate;

/** Structural/quality checks, NOT source verification or product-ingestion approval. */
/** Real labels head the ingredient list many ways ("Other Ingredients:", "Ingredients:", "Inactive Ingredients",
 * "Capsule ingredients:; Other ingredients:", OCR "Oher"). Accept any heading naming ingredients; reject facts-table
 * headings and warnings, which is what this rule exists for. */
export function isIngredientHeading(raw: string, formats?: readonly LabelFormatId[]): boolean {
  const text = raw.trim();
  if (/^inactive(?:\s+ingredients?(?:\(s\))?)?\s*:?$/i.test(text)) return true;
  // KAN-243 (amazon.de, Doctor's Best B09LR81NNL 2026-11-11): German labels head their list "Zutaten:".
  if (/^zutaten(?:liste)?\s*:?$/i.test(text)) return true;
  if (readsGermanIngredientHeadings(formats) && isGermanIngredientHeading(text)) return true;
  if (readsSpanishIngredientHeadings(formats) && isSpanishIngredientHeading(text)) return true;
  if (readsFrenchIngredientHeadings(formats) && isFrenchIngredientHeading(text)) return true;
  if (readsItalianIngredientHeadings(formats) && isItalianIngredientHeading(text)) return true;
  if (!/\b(?:ingredients?|ingr[e\.]{0,2}dients?|oher\s+ingredients)\b/i.test(text)) return false;
  if (/\b(?:supplement|nutrition|drug)\s+facts\b|amount\s+per\s+serving|daily\s+value|contains\s*:|may\s+contain|allergen/i.test(text)) return false;
  return text.length <= 80;
}
/**
 * KAN-243 (amazon.de full run 2026-11-12: 40 products in Review for these headings alone): a German label heads its
 * ingredient list "Inhaltsstoffe:", "INHALTSSTOFFE:", "Liste der Inhaltsstoffe:", "Andere Inhaltsstoffe",
 * "Inhaltsstoffe Kapsel", "Andere Zutaten:", "SONSTIGE ZUTATEN:", "Weitere Zutaten", "Liste der Zutaten:",
 * "Zutaten (Bactoblis®-Formulierung)", "Weitere Bestandteile:", or a multilingual sticker's "Zutaten / Ingredienti /
 * Ingredientes / Ingrédients" whose German list comes first. Every one headed the whole printed list. Not one: a heading
 * that starts in another language ("Ingredienti: // Zutaten:" headed the Italian list), a marketing summary
 * ("WICHTIGSTE INHALTSSTOFFE:"), a product name ("Elektrolyt Kautabletten"), an additive class ("Überzugsmittel") or
 * the facts table's header ("Inhaltsstoffe | Tagesdosis (2 Kapseln) | %NRV*"). Only for a candidate read in the EU
 * format: other storefronts have no translation, so a German list stays a Review there.
 */
const GERMAN_INGREDIENT_HEADING =
  /^(?:(?:liste\s+der|andere|sonstige|weitere)\s+)?(?:zutaten(?:liste)?|inhaltsstoffe?|bestandteile)(?![a-zäöüß])/iu;
const FACTS_TABLE_HEADER = /tagesdosis|tagesportion|\bnrv\b|referenzmenge|n[äa]hrwert|\bpro\s+portion\b|\|/iu;

function isGermanIngredientHeading(text: string): boolean {
  return GERMAN_INGREDIENT_HEADING.test(text) && !FACTS_TABLE_HEADER.test(text) && text.length <= 80;
}

/** Whether a candidate read in these formats may head its list in German. */
export function readsGermanIngredientHeadings(formats: readonly LabelFormatId[] | undefined): boolean {
  return formats?.includes("eu-food-supplement/1") ?? false;
}

/**
 * KAN-243 (amazon.es 2026-11-13, Doctor's Best B09BVX2XS7: "Ingredientes:" refused): a Spanish label heads its list
 * "Ingredientes:", "Otros ingredientes", "Lista de ingredientes" or "Componentes", a multilingual sticker's
 * "Ingredientes / Ingredients" included. Not one: the facts table's header ("Ingredientes | Dosis (2 comprimidos) |
 * %VRN*"). Only for a candidate read in the Spanish format, which only amazon.es reads.
 */
const SPANISH_INGREDIENT_HEADING =
  /^(?:(?:lista\s+de|otros)\s+)?(?:ingredientes|componentes)(?![a-záéíóúüñ])/iu;
const SPANISH_FACTS_TABLE_HEADER = /dosis|\bvrn\b|\bnrv\b|\bcdr\b|nutricional|\|/iu;

function isSpanishIngredientHeading(text: string): boolean {
  return (
    SPANISH_INGREDIENT_HEADING.test(text) && !SPANISH_FACTS_TABLE_HEADER.test(text) && text.length <= 80
  );
}

/** Whether a candidate read in these formats may head its list in Spanish. */
export function readsSpanishIngredientHeadings(formats: readonly LabelFormatId[] | undefined): boolean {
  return formats?.includes("es-food-supplement/1") ?? false;
}

/**
 * KAN-301 (amazon.fr 2026-11-27, Novoma B07DFTD7BW, Granions B0CL9M1SSF): a French label heads its list "Ingrédients :",
 * "INGRÉDIENTS", "Autres ingrédients" or "Liste des ingrédients". Not one: the facts table's header ("INGRÉDIENTS
 * ACTIFS (POUR 1 COMPRIMÉ) | % VNR**"). Only for a candidate read in the French format, which only amazon.fr reads.
 */
const FRENCH_INGREDIENT_HEADING =
  /^(?:(?:liste\s+des|autres)\s+)?ingr[ée]dients(?![a-zàâçéèêëîïôûùüÿœ])/iu;
const FRENCH_FACTS_TABLE_HEADER = /actifs?|\bpour\b|\bpar\b|\bvnr\b|\bar\b|\bdj[rm]\b|teneur|nutritionnel|\|/iu;

function isFrenchIngredientHeading(text: string): boolean {
  // KAN-301 (2026-11-28): «INGRÉDIENTS (pour 4 gélules)» names the serving its list is printed for; only that
  // bracket is set aside, a table header («Ingrédients actifs pour 2 gélules | VNR») is still refused.
  // «INGRÉDIENTS (par dose journalière) :» and «INGRÉDIENTS mg par dose journalière :» (Forté Pharma pages) too.
  const heading = text.replace(
    /\s*(?:\(\s*(?:pour|par)\s[^()]{1,40}\)|(?:mg\s+)?par\s+dose\s+journali[eè]re)\s*:?\s*$/iu,
    "",
  );
  return (
    FRENCH_INGREDIENT_HEADING.test(heading) && !FRENCH_FACTS_TABLE_HEADER.test(heading) && text.length <= 80
  );
}

/** Whether a candidate read in these formats may head its list in French. */
export function readsFrenchIngredientHeadings(formats: readonly LabelFormatId[] | undefined): boolean {
  return formats?.includes("fr-food-supplement/1") ?? false;
}

/**
 * KAN-301 (amazon.it 2026-11-27, Lactoflorene B084G9CCZK, LongLife B0GMQXHKCX): an Italian label heads its list
 * "Ingredienti:", "INGREDIENTI", "Altri ingredienti" or "Elenco degli ingredienti". Not one: the facts table's header
 * ("Contenuti medi | per dose giornaliera | VNR*%"). Only for a candidate read in the Italian format (amazon.it).
 */
const ITALIAN_INGREDIENT_HEADING =
  /^(?:(?:elenco\s+(?:degli\s+)?|altri\s+))?ingredienti(?![a-zàèéìíòóù])/iu;
const ITALIAN_FACTS_TABLE_HEADER = /\bper\s+dose|\bvnr\b|\bnrv\b|tenori|contenuti|nutrizional|\|/iu;

function isItalianIngredientHeading(text: string): boolean {
  return (
    ITALIAN_INGREDIENT_HEADING.test(text) && !ITALIAN_FACTS_TABLE_HEADER.test(text) && text.length <= 80
  );
}

/** Whether a candidate read in these formats may head its list in Italian. */
export function readsItalianIngredientHeadings(formats: readonly LabelFormatId[] | undefined): boolean {
  return formats?.includes("it-food-supplement/1") ?? false;
}

/** The candidate's formats, named only when they change a rule (see LabelImageCandidateSchema.labelFormats). */
export function labelFormatsOfCandidate(
  formats: readonly LabelFormatId[] | undefined,
): { labelFormats?: LabelFormatId[] } {
  return formats &&
    (readsGermanIngredientHeadings(formats) ||
      readsSpanishIngredientHeadings(formats) ||
      readsFrenchIngredientHeadings(formats) ||
      readsItalianIngredientHeadings(formats))
    ? { labelFormats: [...formats] }
    : {};
}

/** The rule that fired and where: row index and printed name, or the section concerned; `rule` names its table entry. */
export type LabelFinding = { code: string; detail: string; rule?: string };
export function assessLabelCandidate(candidate: LabelCandidate) {
  const codes = new Set<string>(), findings: LabelFinding[] = [];
  const warnings: LabelFinding[] = [];
  // Every code keeps the first place that raised it, so a Review can say which row broke which rule.
  const flag = (code: string, detail: string, rule?: string) => { if (!codes.has(code)) findings.push({ code, detail, ...(rule ? { rule } : {}) }); codes.add(code); };
  let componentCount = 0;
  const ingredientListFormula = isIngredientListFormula(candidate) ||
    ("ingredientParagraphReclassified" in candidate && candidate.ingredientParagraphReclassified === true);
  const formula = ingredientListFormula ? null : candidate.formula;
  if (ingredientListFormula) warnings.push({ code: ingredientListNotAFormulaRule.code, rule: ingredientListNotAFormulaRule.id, detail: "formula only repeats the printed Ingredients list; treated as no formula, with the ingredient list retained" });
  const columns = formula?.columns ?? [];
  for (const [at, column] of columns.entries()) {
    column.rows.forEach((_, index) => applyLabelRules([emptyCellRule], { columns, column: at, index }).forEach(f => flag(f.code, f.detail, f.rule)));
    const accepted = acceptedEmptyCells(columns, at);
    column.rows.forEach((row, index) => {
      if (acceptsDailyValueOnlyRow({ columns, column: at, index })) accepted.add(index);
      if (acceptsAmountInName({ rows: column.rows, index })) {
        accepted.add(index);
        warnings.push({ code: "LABEL.AMOUNT_IN_NAME", rule: "amount-enclosed-in-name", detail: `row ${index} "${row.name.text.slice(0, 80)}": amount is printed in the row name` });
      }
    });
    const rows = assessLabelRows(column.rows, accepted);
    rows.findings.forEach(finding => flag(finding.code, finding.detail, finding.rule));
    warnings.push(...rows.warnings);
    componentCount += column.rows.filter(row => row.kind === "blend_component").length;
  }
  const hasIngredients = componentCount > 0 || !!candidate.otherIngredients || hasConfirmedNoOtherIngredients(candidate);
  if ("ingredientDeclaration" in candidate && candidate.ingredientDeclaration && !candidate.ingredientDeclaration.wholeLabelVisible && candidate.ingredientsComplete && candidate.otherIngredients) warnings.push({ code: "LABEL.WHOLE_LABEL_NOT_VISIBLE", detail: "complete printed ingredient list retained without whole-label coverage" });
  if (ingredientDeclarationIncomplete(candidate)) flag("LABEL.INGREDIENTS_INCOMPLETE", "no complete printed list or enabled whole-label absence declaration");
  if (candidate.otherIngredients) {
    if (!isIngredientHeading(candidate.otherIngredients.heading.text, candidate.labelFormats)) flag("LABEL.INGREDIENT_HEADING_INVALID", `ingredient heading "${candidate.otherIngredients.heading.text.slice(0, 80)}" is not an ingredients heading`);
    candidate.otherIngredients.items.forEach(i => applyLabelRules([bracketedMayContainIsNotADeclarationRule], i.text).forEach(f => flag(f.code, f.detail, f.rule)));
  }
  if (!candidate.formula && candidate.formulaComplete || !hasIngredients && candidate.ingredientsComplete) flag("LABEL.COMPLETENESS_CONFLICT", "marked complete with nothing extracted");
  if (formula?.drugFacts && !validDrugFormula(candidate)) flag("LABEL.FORMULA_INCOMPLETE", "Drug Facts requires its heading, active ingredient columns and inactive ingredients");
  if (formula && !candidate.formulaComplete) flag("LABEL.FORMULA_INCOMPLETE", "model marked the formula incomplete");
  // Owner 2026-10-07: a formula need not be perfect; a label (e.g. a website Facts block) that prints no serving
  // size keeps its formula with an empty serving size, never one guessed from directions.
  if (formula && !formula.servingSize && !formula.drugFacts) warnings.push({ code: "LABEL.SERVING_SIZE_MISSING", detail: "formula has no printed serving size; kept with an empty serving size" });
  if (hasIngredients && !candidate.ingredientsComplete) flag("LABEL.INGREDIENTS_INCOMPLETE", candidate.otherIngredients ? "model marked the ingredient list incomplete" : "only blend components, no Other Ingredients list");
  const headingSubject = { formula, formulaComplete: candidate.formulaComplete, otherIngredients: candidate.otherIngredients, issues: candidate.issues };
  let servingWarning = applyLabelRules([servingsPerContainerUncertaintyIsAWarningRule], { formula, issues: candidate.issues });
  let headingWarning = applyLabelRules([drugFactsHeadingAbsenceIsAWarningRule], headingSubject);
  const uncertainIssues = candidate.issues.filter(i => ["UNREADABLE", "AMBIGUOUS", "METADATA_CONFLICT"].includes(i.code));
  // Two independently harmless uncertainty reports can each receive their own warning. Keep the existing
  // whole-answer serving rule for all other multi-issue answers, so a missing section cannot bypass Review.
  if (candidate.issues.length === 2 && uncertainIssues.length === 2) {
    const servingAt = uncertainIssues.findIndex(issue => applyLabelRules([servingsPerContainerUncertaintyIsAWarningRule], { formula, issues: [issue] }).length > 0);
    const headingAt = uncertainIssues.findIndex(issue => applyLabelRules([drugFactsHeadingAbsenceIsAWarningRule], { ...headingSubject, issues: [issue] }).length > 0);
    if (servingAt !== -1 && headingAt !== -1 && servingAt !== headingAt) {
      servingWarning = applyLabelRules([servingsPerContainerUncertaintyIsAWarningRule], { formula, issues: [uncertainIssues[servingAt]!] });
      headingWarning = applyLabelRules([drugFactsHeadingAbsenceIsAWarningRule], { ...headingSubject, issues: [uncertainIssues[headingAt]!] });
    }
  }
  warnings.push(...servingWarning, ...headingWarning);
  const uncertain = servingWarning.length + headingWarning.length === uncertainIssues.length ? null : uncertainIssues[0];
  if (uncertain) flag("LABEL.EVIDENCE_UNCERTAIN", `model reported ${uncertain.code}${"detail" in uncertain && uncertain.detail ? `: ${String(uncertain.detail).slice(0, 160)}` : ""}`);
  // A contradiction is a section marked complete and also reported missing. A partly visible section reported
  // missing is only incomplete (owner 2026-10-07): it is left out, and the label's complete sections still count.
  if (formula && candidate.formulaComplete && candidate.issues.some(i => i.code === "FORMULA_MISSING") ||
      hasIngredients && candidate.ingredientsComplete && candidate.issues.some(i => i.code === "INGREDIENTS_MISSING")) flag("LABEL.COMPLETENESS_CONFLICT", "a section marked complete is also reported missing");
  if (!formula && !hasIngredients) flag("LABEL.CORE_MISSING", `no formula and no ingredients${candidate.issues[0] && "detail" in candidate.issues[0] && candidate.issues[0].detail ? `; model: ${String(candidate.issues[0].detail).slice(0, 160)}` : ""}`);
  return { status: codes.size ? "review" as const : formula && hasIngredients ? "candidate" as const : "partial" as const,
    codes: [...codes], findings, warnings };
}

/** Small projection for structural comparison; group identity is never the printed name. */
export function labelFormulaStructure(candidate: LabelCandidate) {
  const text = (f: { text: string } | null) => f?.text.replace(/\s+/gu, " ").trim() ?? null;
  return candidate.formula ? { ...(candidate.formula.drugFacts ? { drugFacts: text(candidate.formula.drugFacts) } : {}), servingSize: text(candidate.formula.servingSize),
    servingsPerContainer: text(candidate.formula.servingsPerContainer), columns: candidate.formula.columns.map(c => ({
      heading: text(c.heading), ...(c.dailyValueHeading ? { dailyValueHeading: text(c.dailyValueHeading) } : {}), rows: c.rows.map(r => ({ kind: r.kind, name: text(r.name), amount: text(r.amount),
        ...(r.purpose ? { purpose: text(r.purpose) } : {}),
        amountStatus: r.amountStatus, dailyValue: text(r.dailyValue), parentRowIndex: r.parentRowIndex })),
    })) } : null;
}

/** Drug Facts is an explicit cited panel, never inferred from missing serving metadata. */
function validDrugFormula(candidate: LabelCandidate): boolean {
  const formula = candidate.formula;
  return !!formula?.drugFacts && drugFactsHeading.test(formula.drugFacts.text) &&
    !!candidate.otherIngredients && drugInactiveHeading.test(candidate.otherIngredients.heading.text) &&
    formula.columns.every(column => !!column.heading && drugActiveHeading.test(column.heading.text) &&
      column.rows.every(row => row.kind === "nutrient" && row.parentRowIndex === null && row.dailyValue === null));
}

/** Freeze historical model output formats; optional contract additions must not alter old prompts. */
export function legacyLabelExtractionSchema<F extends z.ZodType>(field: F) {
  const schema = labelExtractionSchema(field);
  const formula = schema.shape.formula.unwrap();
  const column = formula.shape.columns.element;
  return schema.extend({ formula: formula.omit({ drugFacts: true }).extend({
    columns: z.array(column.omit({ dailyValueHeading: true }).extend({ rows: z.array(column.shape.rows.element.omit({ purpose: true })).min(1).max(200) })).min(1).max(8),
  }).nullable() });
}
