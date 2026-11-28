import { BrandEnrichmentWorkflowInputSchema } from "@crawl-automation/v3-contracts";
import { describe, expect, it } from "vitest";
import {
  ApiBrandEnrichmentSchema,
  brandEnrichmentWorkflowSettings,
} from "./brand-enrichment-parts.js";

const needs = [{ resourceId: "mini-model-account", units: 1 }];
const config = ApiBrandEnrichmentSchema.parse({
  taskQueue: "v3.brand-enrichment",
  queues: { activities: "q", model: "q", browser: "v3.browser.server2-ego-space-17" },
  resources: {
    queue: "v3.resources.v1",
    activities: Object.fromEntries(
      ["brandFamily", "brandResearch", "brandApollo", "brandContacts", "brandReview"].map(
        (name) => [name, needs],
      ),
    ),
  },
  secretsFile: "/private/supply-smart.env",
  testSecretsFile: "/private/test-supply-smart.env",
});

describe("brand-enrichment workflow settings from the API config (2026-11-28)", () => {
  it("hands on neither secret file path, and the workflow accepts what it gets", () => {
    const settings = brandEnrichmentWorkflowSettings(config);
    expect(settings).not.toHaveProperty("secretsFile");
    expect(settings).not.toHaveProperty("testSecretsFile");
    const runId = "3f721d28-9c1e-4763-b9ca-deb535e2237c";
    expect(BrandEnrichmentWorkflowInputSchema.parse({ runId, settings }).settings).toEqual(
      settings,
    );
  });
});
