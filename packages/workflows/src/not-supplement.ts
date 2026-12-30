import { NotSupplementSchema, type NotSupplement } from "@crawl-automation/v3-contracts";
import { patched } from "@temporalio/workflow";
import { z } from "zod";
import type { CaptureResult, ProductPipelineInput } from "./pipeline-model.js";

type Captured = Extract<CaptureResult, { status: "captured" }>;

/**
 * Owner 2026-12-30: a pet product its store files under care, main food or dental sticks ends without its label being
 * read, even when a label is printed (Vet Worthy ear wipes, B0GWN3B3DK). A product whose formula is already collected
 * never comes here, so its price and sales go on being updated.
 */
export function labelNeverRead(input: ProductPipelineInput, captured: Captured) {
  return captured.labelNeverRead && patched("label-never-read-v1")
    ? outsideSupplements(input, captured, { categories: captured.labelNeverRead, reviewCode: null })
    : null;
}

/**
 * Owner 2026-10-08: a label Review for a product its store files outside supplements finishes it without a formula.
 * Only new histories (marker) and only captures that carry the store's breadcrumb.
 */
export function notSupplement(input: ProductPipelineInput, captured: Captured, result: unknown) {
  const review = z
    .object({
      status: z.literal("review"),
      code: z.string().optional(),
      codes: z.array(z.string()).optional(),
    })
    .passthrough();
  const parsed = review.safeParse(result);
  if (!captured.nonSupplement || !parsed.success || !patched("not-supplement-v1")) {
    return null;
  }
  return outsideSupplements(input, captured, {
    categories: captured.nonSupplement,
    reviewCode: parsed.data.code ?? parsed.data.codes?.[0] ?? null,
  });
}

function outsideSupplements(
  input: ProductPipelineInput,
  captured: Captured,
  found: Pick<NotSupplement, "categories" | "reviewCode">,
) {
  const { listingId, variantId } = captured.sourcePlan.owner;
  return NotSupplementSchema.parse({
    status: "not-supplement",
    operationId: input.operationId,
    listingId,
    variantId,
    reason: "PRODUCT.NOT_SUPPLEMENT",
    policy: "store-category/1",
    ...found,
  });
}
