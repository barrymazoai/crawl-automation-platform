import { describe, expect, it } from "vitest";
import { BrandEnrichmentWorkflowInputSchema } from "./brand-enrichment-workflow.js";

const needs = [{ resourceId: "mini-model-account", units: 1 }];
// The saved input of the 2026-11-10 marketplace runs (Server 二 Temporal), file paths replaced.
const saved = {
  runId: "3f721d28-9c1e-4763-b9ca-deb535e2237c",
  settings: {
    taskQueue: "v3.brand-enrichment",
    queues: {
      activities: "v3.brand-enrichment",
      model: "v3.brand-enrichment",
      browser: "v3.browser.server2-ego-space-14",
    },
    resources: {
      queue: "v3.resources.v1",
      releaseOnReview: true,
      maxWaitSeconds: 3600,
      activities: Object.fromEntries(
        ["brandFamily", "brandResearch", "brandApollo", "brandContacts", "brandReview"].map(
          (name) => [name, needs],
        ),
      ),
    },
    limits: { subBrands: 20, apolloSearches: 3, productPollSeconds: 30, productMaxPolls: 2880 },
    testSecretsFile: "/private/test-supply-smart.env",
  },
};

describe("brand-enrichment workflow input (2026-11-28)", () => {
  it("reads a run started with the API's testSecretsFile, without it", () => {
    const input = BrandEnrichmentWorkflowInputSchema.parse(saved);
    expect(input.settings).not.toHaveProperty("testSecretsFile");
    expect(input.settings.queues.browser).toBe("v3.browser.server2-ego-space-14");
  });

  it("still refuses any other key it does not know", () => {
    const other = { ...saved, settings: { ...saved.settings, secretsFile: "/private/x.env" } };
    expect(() => BrandEnrichmentWorkflowInputSchema.parse(other)).toThrow(/unrecognized/i);
  });
});
