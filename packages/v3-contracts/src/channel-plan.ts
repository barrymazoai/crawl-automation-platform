import { z } from "zod";
import { ArtifactRefSchema, ExecutionIdSchema, ObservationSchema, Sha256Schema, ObjectKeySchema, assertArtifactBelongsTo } from "./artifacts.js";
import { TextCompatibilitySchema } from "./text.js";
import { ProcessingCompatibilitySchema } from "./processing.js";
import { SourceBindingSchema, AcquisitionReviewSchema } from "./acquisition.js";
import { SavedProductWorkflowInputSchema } from "./product-evidence.js";
import { ChannelProductEvidenceSchema } from "./channel-evidence.js";
import { AMAZON_CHANNELS, isAmazonChannel } from "./amazon-marketplaces.js";

/** Execution order is independent of the label merge policy; omitted inputs retain legacy plans. */
export const LabelSourcePolicySchema = z.strictObject({ version: z.literal("label-sources/1"), order: z.enum(["images-first", "text-first"]) });
export const LabelPreparationSchema = z.strictObject({ pageHasLabelSection: z.boolean(), pageFactsComplete: z.boolean() });
export const ChannelPlanInputSchema = z.strictObject({
  sourcePolicy: LabelSourcePolicySchema.optional(),
  operationId: ExecutionIdSchema, owner: ObservationSchema, channel: z.enum(["swanson", ...AMAZON_CHANNELS, "dtc", "gnc", "costco"]),
  parserVersion: z.enum(["swanson-rendered/1", "amazon-rendered/1", "amazon-in-rendered/1", "amazon-uk-rendered/1", "amazon-ca-rendered/1", "amazon-de-rendered/1", "amazon-es-rendered/1", "amazon-fr-rendered/1", "amazon-it-rendered/1", "dtc-rendered/1", "dtc-agent/1", "gnc-rendered/1", "costco-rendered/1"]), expectedUrl: z.string().url().max(4096), source: ArtifactRefSchema,
  binding: SourceBindingSchema, text: TextCompatibilitySchema.refine(c => c.resultSchemaVersion === 2),
  ocr: ProcessingCompatibilitySchema.refine(c => c.resultSchemaVersion === 2), visionConfigFingerprint: Sha256Schema,
  // Omitted: page text plus every product image (download, OCR, vision), as before. text-facts-first/1: when the
  // selected product's own facts text is complete, that text is the only (required) formula source and no image is
  // planned; incomplete facts keep the images. Opt-in requires a NEW plan operation.
  factsPolicy: z.literal("text-facts-first/1").optional(),
}).superRefine((i, ctx) => {
  try { assertArtifactBelongsTo(i.source, i.owner); } catch { ctx.addIssue({ code: "custom", message: "Source owner conflict" }); }
  // A projection comes from an owned browser page or, for Amazon, Swanson and GNC, from one archived static HTTP fetch
  // through a provider route (ScraperAPI). Costco children of a multi-child page carry their item number (2026-10-05).
  if (i.source.kind !== "result-json" || ![`${i.channel}.browser-projection`, ...(isAmazonChannel(i.channel) || i.channel === "swanson" || i.channel === "gnc" || i.channel === "costco" ? [`${i.channel}.http-projection`] : [])].includes(i.source.producer.module) ||
    i.source.producer.implementationVersion !== i.parserVersion || !(i.parserVersion === `${i.channel}-rendered/1` || (i.channel === "dtc" && i.parserVersion === "dtc-agent/1")) || i.source.producer.operationId === i.operationId || (i.channel === "swanson" ? i.owner.variantId === null : i.channel !== "dtc" && i.channel !== "costco" && i.owner.variantId !== null))
    ctx.addIssue({ code: "custom", message: "Rendered source provenance required" });
});
export type ChannelPlanInput = z.infer<typeof ChannelPlanInputSchema>;
export const ChannelProductPlanSchema = z.strictObject({ codec: z.literal("channel-plan/1"), input: ChannelPlanInputSchema,
  labelPreparation: LabelPreparationSchema.optional(),
  product: ChannelProductEvidenceSchema, fragment: ArtifactRefSchema.nullable(), manifest: SavedProductWorkflowInputSchema.shape.manifest,
  // Retained private-side plan only. Temporal outcome contains opaque resource IDs, not provider URLs.
  files: z.array(z.strictObject({ resourceId: ExecutionIdSchema, url: z.string().url().max(4096) })).max(100),
});
export type ChannelProductPlan = z.infer<typeof ChannelProductPlanSchema>;
export const ChannelPlanOutcomeSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("prepared"), operationId: ExecutionIdSchema, inputFingerprint: Sha256Schema,
    evidenceKey: ObjectKeySchema, manifest: SavedProductWorkflowInputSchema.shape.manifest }), AcquisitionReviewSchema,
]);
export type ChannelPlanOutcome = z.infer<typeof ChannelPlanOutcomeSchema>;
