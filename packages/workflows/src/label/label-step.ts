import type {
  ChannelPlanInput,
  ChannelPlanOutcome,
  LabelFormatId,
} from "@crawl-automation/v3-contracts";
import type { PipelineActivities, ProductPipelineInput } from "../pipeline-model.js";

export interface LabelStep {
  input: ProductPipelineInput;
  pipeline: PipelineActivities;
  sourcePlan: ChannelPlanInput;
  /** The product's own label formats, when not its channel's. */
  labelFormats?: LabelFormatId[] | undefined;
  manifest: Extract<ChannelPlanOutcome, { status: "prepared" }>["manifest"];
}
