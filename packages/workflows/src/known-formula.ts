import type { ChannelPlanInput } from "@crawl-automation/v3-contracts";
import {
  KnownFormulaSchema,
  type PipelineActivities,
  type ProductPipelineInput,
} from "./pipeline-model.js";

/** The product's own collected formula, when it has one. */
export async function knownFormula(
  input: ProductPipelineInput,
  pipeline: PipelineActivities,
  sourcePlan: ChannelPlanInput,
) {
  const { listingId, variantId } = sourcePlan.owner;
  const { runId, channel } = input;
  const known = KnownFormulaSchema.parse(
    await pipeline.findKnownFormula({ runId, channel, listingId, variantId }),
  );
  return (
    known && {
      status: "collected",
      reusedFormula: true,
      operationId: known.operationId,
      observation: sourcePlan.owner,
    }
  );
}
