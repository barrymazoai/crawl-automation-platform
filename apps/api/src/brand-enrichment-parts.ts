import { isAbsolute } from "node:path";
import { z } from "zod";
import {
  loadBrandEnrichmentSecrets,
  SupplySmartRpc,
  SupplySmartBrandRequests,
  SupplySmartCompaniesClient,
  PostgresBrandEnrichmentRuns,
  PostgresBrandEnrichmentReviews,
  PostgresMarketplaceBrands,
  PostgresBrandCompany,
  TemporalBrandEnrichment,
  SupplySmartProductDelivery,
} from "@crawl-automation/adapters";
import { BrandEnrichmentService, BrandProductRedelivery } from "@crawl-automation/app";
import {
  BrandEnrichmentWorkflowSettingsSchema,
  type BrandEnrichmentWorkflowSettings,
} from "@crawl-automation/v3-contracts";
import type { Database, ObjectStore, TemporalClient } from "@crawl-automation/platform";

export const ApiBrandEnrichmentSchema = BrandEnrichmentWorkflowSettingsSchema.safeExtend({
  secretsFile: z.string().refine(isAbsolute, "Must be an absolute path"),
  /**
   * KAN-259 (owner 2026-11-07): the test Supply Smart's own `.env` (SUPPLY_SMART_* only), used only by
   * `productSync.deliverDtc` with `target: "test"`; without it that target is refused.
   */
  testSecretsFile: z.string().refine(isAbsolute, "Must be an absolute path").optional(),
});

/**
 * What every brand-enrichment workflow is started with: the API's settings without its secret file paths. Checked here
 * against the workflow's own strict schema, so a key the workflow does not know fails in the API, not in each started
 * run (2026-11-28: `testSecretsFile`, added 11-07, was handed on and every run since stopped at its first step).
 */
export function brandEnrichmentWorkflowSettings(
  settings: z.infer<typeof ApiBrandEnrichmentSchema>,
): BrandEnrichmentWorkflowSettings {
  const { secretsFile: _secretsFile, testSecretsFile: _testSecretsFile, ...workflow } = settings;
  return BrandEnrichmentWorkflowSettingsSchema.parse(workflow);
}

/** Composition root only: reads private credentials lazily; no intake or background polling. */
export async function brandEnrichmentService(parts: {
  database: Database;
  temporal: TemporalClient;
  config: { brandEnrichment?: z.infer<typeof ApiBrandEnrichmentSchema> | undefined };
  /** Saved product projections in R2; without them this API cannot deliver products. */
  storageReaders?: { objects: Pick<ObjectStore, "read"> } | null;
}) {
  const settings = parts.config.brandEnrichment;
  if (!settings) {
    return undefined;
  }
  const secrets = await loadBrandEnrichmentSecrets(settings.secretsFile);
  const rpc = new SupplySmartRpc(secrets.supplySmart);
  const workflowSettings = brandEnrichmentWorkflowSettings(settings);
  const runs = new PostgresBrandEnrichmentRuns(parts.database);
  const objects = parts.storageReaders?.objects;
  return new BrandEnrichmentService({
    ...(objects
      ? {
          redelivery: new BrandProductRedelivery({
            runs,
            delivery: new SupplySmartProductDelivery({ database: parts.database, rpc, objects }),
          }),
        }
      : {}),
    runs,
    marketplace: new PostgresMarketplaceBrands(parts.database),
    matches: new PostgresBrandCompany(parts.database),
    reviews: new PostgresBrandEnrichmentReviews(parts.database),
    requests: new SupplySmartBrandRequests(rpc),
    companies: new SupplySmartCompaniesClient(rpc),
    gateway: new TemporalBrandEnrichment(parts.temporal.client, workflowSettings),
  });
}
