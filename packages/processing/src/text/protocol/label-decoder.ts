import { labelValidationErrors } from "../../label/validation-errors.js";
import {
  LabelTextCandidateSchema,
  LabelAnchorSchema,
  legacyLabelExtractionSchema,
  LabelTextWireSchema,
  assessLabelCandidate,
  type LabelFormatId,
  type TextInput,
} from "@crawl-automation/v3-contracts";
import type { z } from "zod";
import { drugStructureCodes } from "./drug-label.js";
import { coversEveryPrintedCharacter } from "./coverage.js";
import { evidenceLines, type Quote } from "./evidence-lines.js";
import { exclusionCodes } from "./label-exclusions.js";
import { equivalentFootnoteAllowed, labelCoverage } from "./label-coverage.js";
import { ingredientCodes, rowOrderCodes } from "./label-structure.js";
import { normalizeCompositionIngredients, textAssessmentCodes } from "./label-assessment.js";
import { labelLimitErrors } from "./label-limits.js";
import { marketRules, type MarketLabelRules } from "../../label/markets/market-rules.js";
import { QuotePlacer } from "./quote-placer.js";
import { isWithinText, splitsCharacter } from "./text-range.js";
import { textLimits } from "../limits.js";
import { separateTextIngredientDeclarations } from "./ingredient-declarations.js";
import { normalizeUndosedIngredientParagraph } from "./undosed-ingredient-normalization.js";
import { petTextCodes } from "./pet-text.js";
import { normalizeNoFactsIngredientList } from "./no-facts-ingredient-list.js";

type Wire = z.infer<typeof LabelTextWireSchema>;
type Candidate = z.infer<typeof LabelTextCandidateSchema>;

export interface DecodedLabel {
  candidate: Candidate;
  status: ReturnType<typeof assessLabelCandidate>["status"] | "review";
  /** Label check codes (`LABEL.*`); empty when the answer is a candidate. */
  codes: string[];
  /** Cited dose-related notes retained without changing a row amount. */
  warnings: { code: string; detail: string }[];
}

/** A label answer to read: the task's range, the full text, the raw answer and the policy it was asked under. */
export interface LabelTextRequest {
  scope: Pick<TextInput, "range">;
  text: string;
  response: string;
  policyVersion?: string;
  /** KAN-243: the market's label formats (a non-US task's); absent = US. */
  formats?: readonly LabelFormatId[] | undefined;
}

/** Reads a label-extraction/1 answer: places every quote in the text, then runs the label checks. */
export function decodeLabelText(request: LabelTextRequest): DecodedLabel {
  const { scope, text, response, policyVersion = "label-text/2" } = request;
  assertLimits(scope, text, response);
  const schema =
    policyVersion === "label-text/5" || policyVersion === "label-text/6"
      ? LabelTextWireSchema
      : legacyLabelExtractionSchema(LabelAnchorSchema);
  const wire: Wire = schema.parse(JSON.parse(response));
  const quotes = new QuotePlacer(evidenceLines(scope, text), text);
  const candidate = LabelTextCandidateSchema.parse(quotes.place(wire));
  const modelExclusions = candidate.exclusions.length;
  const ingredientHeading = normalizeUndosedIngredientParagraph(candidate, text, scope.range);
  normalizeNoFactsIngredientList(candidate, text, scope.range);
  separateTextIngredientDeclarations(candidate);
  const market = marketRules(request.formats);
  normalizeCompositionIngredients(candidate, market, request);
  return validateCandidate({
    candidate,
    text,
    range: scope.range,
    policyVersion,
    market,
    formats: request.formats,
    modelExclusions,
    placed: ingredientHeading ? [...quotes.placed, ingredientHeading] : quotes.placed,
  });
}

function validateCandidate(input: {
  candidate: Candidate;
  text: string;
  range: TextInput["range"];
  policyVersion: string;
  market: MarketLabelRules;
  formats: readonly LabelFormatId[] | undefined;
  modelExclusions: number;
  placed: readonly Quote[];
}): DecodedLabel {
  const { candidate, text, range, policyVersion, modelExclusions, placed } = input;
  const assessment = assessLabelCandidate(candidate);
  const structureCodes = ingredientCodes(candidate, text);
  const codes = new Set([
    ...textAssessmentCodes(candidate, assessment.codes),
    ...rowOrderCodes(candidate),
    ...drugStructureCodes(candidate, text, range),
    ...structureCodes,
    // Model exclusions still need policy review; decoded slices already have exact placed citations.
    ...exclusionCodes({
      candidate: { ...candidate, exclusions: candidate.exclusions.slice(0, modelExclusions) },
      text,
      policyVersion,
    }),
  ]);
  const coverage = labelCoverage(candidate, { text, range }, placed);
  if (!coversEveryPrintedCharacter(text, range, coverage)) {
    codes.add(labelValidationErrors.code("LABEL.EXTRACTION_INCOMPLETE"));
  }
  const warnings = candidateWarnings(candidate, text, assessment.warnings);
  const marketCodes = input.market.textCodes(candidate, [...codes], { text, policyVersion });
  const kept = new Set(
    petTextCodes(candidate, marketCodes, { text, policyVersion, formats: input.formats }),
  );
  const status = candidateStatus({ candidate, assessment, codes: kept });
  return { candidate, status, codes: [...kept], warnings };
}

function candidateWarnings(
  candidate: Candidate,
  text: string,
  warnings: DecodedLabel["warnings"],
): DecodedLabel["warnings"] {
  const equivalent = candidate.exclusions
    .filter((exclusion) => equivalentFootnoteAllowed(exclusion, candidate, text))
    .map((exclusion) => ({ code: "equivalent-footnote", detail: exclusion.quote.text }));
  return [...warnings, ...equivalent];
}

function candidateStatus(input: {
  candidate: Candidate;
  assessment: ReturnType<typeof assessLabelCandidate>;
  codes: Set<string>;
}): DecodedLabel["status"] {
  const { candidate, assessment, codes } = input;
  if (codes.size) {
    return "review";
  }
  if (assessment.status === "review") {
    return candidate.formula ? "candidate" : "partial";
  }
  return assessment.status;
}

function assertLimits(scope: Pick<TextInput, "range">, text: string, response: string): void {
  const tooLarge =
    Buffer.byteLength(response) > textLimits.responseBytes ||
    text.length > textLimits.sourceTextLength;
  if (tooLarge || !isWithinText(scope.range, text.length)) {
    throw labelLimitErrors.create("LABEL.TEXT_LIMIT");
  }
  if (splitsCharacter(text, scope.range)) {
    throw labelLimitErrors.create("LABEL.TEXT_RANGE");
  }
}
