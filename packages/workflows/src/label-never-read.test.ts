import { beforeEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ prepare: vi.fn(), reuse: vi.fn(), label: vi.fn(), patched: true }));

vi.mock("@temporalio/workflow", () => ({
  patched: (marker: string) => marker === "label-never-read-v1" && env.patched,
  proxyActivities: () => ({ prepareChannelProduct: env.prepare }),
}));
vi.mock("./sibling-reuse.js", () => ({ reuseSiblingFormula: env.reuse }));
vi.mock("./stream-label.js", () => ({ streamLabel: env.label }));
vi.mock("@crawl-automation/v3-contracts", async (original) => ({
  ...(await original<object>()),
  ChannelPlanOutcomeSchema: { parse: (value: unknown) => value },
}));

import { collectCapturedProduct } from "./collect-captured-product.js";

const categories = ["Pet Supplies", "Dogs", "Health Supplies", "Ear Care"];
const run = (known: object | null, options: { forceFormula?: boolean } = {}) =>
  collectCapturedProduct(
    {
      operationId: "op-1",
      runId: "7b0c6a52-3a47-4f5b-9a4e-4c3c1f0a9d11",
      channel: "amazon",
      queues: { plan: "plan" },
      ...options,
    } as never,
    { findKnownFormula: async () => known } as never,
    {
      status: "captured",
      sourcePlan: { owner: { listingId: "B0GWN3B3DK", variantId: null } },
      labelNeverRead: categories,
    } as never,
  );
const ended = {
  status: "not-supplement",
  reason: "PRODUCT.NOT_SUPPLEMENT",
  categories,
  reviewCode: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  env.patched = true;
  env.prepare.mockResolvedValue({ status: "prepared", manifest: {} });
  env.reuse.mockResolvedValue(null);
  env.label.mockResolvedValue({ status: "collected" });
});

it.each([{}, { forceFormula: true }])(
  "ends a never-read category before any label work %o (KAN-341)",
  async (options) => {
    expect(await run(null, options)).toMatchObject(ended);
    expect(env.reuse).not.toHaveBeenCalled();
    expect(env.label).not.toHaveBeenCalled();
  },
);

it("keeps updating a product whose formula is already collected", async () => {
  expect(await run({ operationId: "label-known" })).toMatchObject({
    status: "collected",
    reusedFormula: true,
    operationId: "label-known",
  });
});

it("replays a history recorded before the rule with its label work", async () => {
  env.patched = false;
  expect(await run(null)).toEqual({ status: "collected" });
  expect(env.label).toHaveBeenCalledOnce();
});
