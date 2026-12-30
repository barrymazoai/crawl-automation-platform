import type { ChannelPlanInput, LabelFormatId } from "@crawl-automation/v3-contracts";
import type { NotSupplement } from "@crawl-automation/v3-contracts";
import type { ChannelId } from "../adapter.js";
import type { ProductFamily } from "../product-family.js";
import type { CapturedPage } from "./captured-page.js";
import type { ListingSighting } from "./listing-sighting.js";

/** One product of one run, as the pipeline asks for it. */
export interface CaptureRequest {
  runId: string;
  channel: ChannelId;
  url: string;
  brandId: string;
  sourceId: string;
  /** The catalog of sourceId; absent in product workflows started before source binding. */
  sourceUrl?: string | undefined;
  /** Unique per product per run; names the archive, the projection and the plan. */
  operationId: string;
}

/** Which model and OCR settings the formula planner writes into its tasks, and the capture's egress. */
export type PlanSettings = Pick<ChannelPlanInput, "text" | "ocr" | "visionConfigFingerprint"> & {
  egressId: string;
  factsPolicy?: ChannelPlanInput["factsPolicy"];
  /** Whole Foods formula requests use the Amazon setting. */
  sourceOrder?: Partial<
    Record<Exclude<ChannelId, "wholefoods">, NonNullable<ChannelPlanInput["sourcePolicy"]>["order"]>
  >;
};

/** A variant the captured page names, as its own address; queued by the pipeline when never seen before. */
export interface DiscoveredVariant {
  url: string;
  listingId: string;
  variantId: string | null;
}

export interface FamilyCaptureResult {
  status: "captured-family";
  listingId: string;
  variantId: string | null;
  archiveKey: string;
  page: CapturedPage;
  discovered?: DiscoveredVariant[];
}

export type ChannelCaptureResult = ProductCaptureResult | FamilyCaptureResult;

export type ProductCaptureResult =
  | {
      status: "captured";
      sourcePlan: ChannelPlanInput;
      /** Whether the page's own facts text is complete enough to read the formula without images. */
      factsComplete: boolean;
      /** The page's supplement facts as text, for the sibling-formula label check; null when absent. */
      labelText: string | null;
      /** The product's family as its page shows it; null when the adapter reads none. */
      family: ProductFamily | null;
      /** What the page showed, for the metrics history (recorded by the pipeline, not passed to the workflow). */
      page: CapturedPage;
      /** The page's other variants, for adapters that discover them. */
      discovered?: DiscoveredVariant[];
      /** The store's breadcrumb, when it files the product outside supplements (owner 2026-10-08). */
      nonSupplement?: string[];
      /** The store's breadcrumb, when a product filed there never has its label read (owner 2026-12-30). */
      labelNeverRead?: string[];
      /** The label formats of the product's department, when not the channel's own (pet supplements). */
      labelFormats?: LabelFormatId[];
    }
  | {
      /** The revisit showed the listing is unlisted (the reason is recorded); nothing was parsed or planned. */
      status: "sighted";
      listingId: string;
      variantId: string | null;
      sighting: ListingSighting;
    }
  | NotSupplement;
