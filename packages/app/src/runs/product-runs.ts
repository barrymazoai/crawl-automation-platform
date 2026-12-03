import type { CaptureMode, ChannelRegistry } from "@crawl-automation/channels-core";
import type { ResourceGate } from "@crawl-automation/v3-contracts";
import type { ProductPipelineInput } from "@crawl-automation/workflows";
import type { Channel } from "../delivery/delivery-coordinator.js";
import { appErrors } from "../errors.js";
import type { ProductRun } from "./run-model.js";
import type { BrandScanStore } from "../brand-scans/ports.js";
import { assertSourcePolicy } from "../brands/source-policy.js";

/** A product run's workflow ID (the product_run table checks the same rule). */
export const productRunWorkflowId = (runId: string) => `product-run-${runId}`;

export interface ProductSource {
  brandId: string;
  channel: Channel;
}

export interface AcceptedProductRun {
  runId: string;
  workflowId: string;
  channel: Channel;
  brandId: string;
  sourceId: string;
  url: string;
  /** Temporal's run ID once the workflow was started; null before. */
  startedRunId: string | null;
}

export interface ProductRunStore {
  source(sourceId: string): Promise<ProductSource | null>;
  /** Accepts the run once; repeating the same request returns it, a different one under its ID is refused. */
  accept(run: ProductRun & ProductSource): Promise<AcceptedProductRun>;
  markStarted(runId: string, startedRunId: string): Promise<void>;
}

export interface PipelineStarter {
  /** Starts the product workflow once; when it already exists, returns the existing run's ID. */
  start(workflowId: string, input: ProductPipelineInput): Promise<{ startedRunId: string }>;
}

/**
 * Where product workflows run, and the permits each channel's capture takes. `captureResources` (owner 2026-12-03,
 * KAN-311) replaces them for one capture mode: a DTC product of an `http` site takes the ScraperAPI lane on the
 * pipeline worker, never an Ego space.
 */
export interface PipelineTargets {
  queues: ProductPipelineInput["queues"];
  channels: Partial<
    Record<
      Channel,
      {
        resources: ResourceGate;
        captureResources?: Partial<Record<CaptureMode, ResourceGate>> | undefined;
      }
    >
  >;
}

export interface ProductRunDeps {
  store: ProductRunStore;
  sources: Pick<BrandScanStore, "sources">;
  starter: PipelineStarter;
  registry: ChannelRegistry;
  targets: PipelineTargets;
}

/** Accepts a product run and starts its workflow; a repeated request only finishes what the first began. */
export class ProductRuns {
  constructor(private readonly deps: ProductRunDeps) {}

  async submit(run: ProductRun): Promise<string> {
    const source = await this.deps.store.source(run.sourceId);
    if (!source) {
      throw appErrors.create("RUN.SOURCE_NOT_FOUND", { details: { sourceId: run.sourceId } });
    }
    if (source.channel === "dtc") {
      await this.deps.registry.refresh();
    }
    const target = this.deps.targets.channels[source.channel];
    if (!target) {
      throw appErrors.create("RUN.CHANNEL_UNSUPPORTED", { details: { channel: source.channel } });
    }
    // Refuses a page of another site before anything is stored.
    const sourceUrl = await this.sourceUrl(run.sourceId, source);
    this.deps.registry.forBrandSource(source.channel, sourceUrl).productAddress(run.url);
    const resources = this.captureResources(source.channel, sourceUrl);
    const accepted = await this.deps.store.accept({ ...run, ...source });
    if (accepted.startedRunId === null) {
      const input = {
        ...this.pipelineInput(accepted, resources, sourceUrl),
        ...(run.forceFormula ? { forceFormula: true as const } : {}),
      };
      const { startedRunId } = await this.deps.starter.start(accepted.workflowId, input);
      await this.deps.store.markStarted(accepted.runId, startedRunId);
    }
    return accepted.runId;
  }

  /** The permits of this source's capture mode: its own, or the channel's when it has none of its own. */
  private captureResources(channel: Channel, sourceUrl: string | undefined): ResourceGate {
    const target = this.deps.targets.channels[channel];
    const capture = this.deps.registry.forBrandSource(channel, sourceUrl).captureModes[0];
    const own = capture ? target?.captureResources?.[capture] : undefined;
    // DTC's channel permits are an Ego space: an HTTP capture without its own permits is refused, not run on them.
    const resources = own ?? (capture === "http" && channel === "dtc" ? null : target?.resources);
    if (!resources) {
      throw appErrors.create("RUN.CHANNEL_UNSUPPORTED", { details: { channel, capture } });
    }
    return resources;
  }

  private async sourceUrl(sourceId: string, product: ProductSource): Promise<string | undefined> {
    if (product.channel !== "dtc") {
      return undefined;
    }
    const sources = await this.deps.sources.sources([sourceId]);
    const source = sources.find((entry) => entry.sourceId === sourceId);
    if (!source || source.channel !== product.channel || source.brandId !== product.brandId) {
      throw appErrors.create("RUN.SOURCE_NOT_FOUND", { details: { sourceId } });
    }
    assertSourcePolicy(this.deps.registry, source);
    return source.url;
  }

  private pipelineInput(
    run: AcceptedProductRun,
    resources: ResourceGate,
    sourceUrl?: string,
  ): ProductPipelineInput {
    return {
      codec: "product-pipeline/1",
      runId: run.runId,
      channel: run.channel,
      capture: this.deps.registry.forBrandSource(run.channel, sourceUrl).captureModes[0],
      url: run.url,
      brandId: run.brandId,
      sourceId: run.sourceId,
      ...(sourceUrl ? { sourceUrl } : {}),
      operationId: `product-${run.runId}`,
      queues: this.deps.targets.queues,
      resources,
    };
  }
}
