import { z } from "zod";
import {
  SiteUrlSchema,
  type SiteAnalysis,
  type SiteAnalysisLimits,
  type SiteAnalysisResult,
} from "@crawl-automation/v3-contracts";
import { siteAnalysisErrors } from "./errors.js";
import { siteAnalysisLimitsReached } from "./apply-limits.js";
import { SiteAnalysisTaskSchema, type SiteAnalysisTaskProgress } from "./site-analysis-tasks.js";

export const AnalyzeSiteSchema = z.strictObject({ requestId: z.uuid(), url: SiteUrlSchema });
export const ApplySiteAnalysisSchema = z
  .strictObject({
    requestId: z.uuid(),
    analysisId: z.uuid(),
    brands: z.array(z.string().trim().min(1)).min(1).max(500).optional(),
    /** Apply only this exact catalog; discovery of the wider site cannot widen a collection task. */
    catalogUrl: SiteUrlSchema.optional(),
    /** Explicitly persist one queued brand task per verified source; old callers only save sources. */
    enqueue: z.boolean().optional(),
    /** Correct settings only on an existing DTC source, retaining its previous settings in history. */
    replaceSettings: z.boolean().optional(),
    /**
     * Brand enrichment on a parent's own site (owner 2026-11-04, KAN-253): catalogs take the family's sub-brand name
     * (or an existing source's name for the same catalog URL), and product pages naming the parent still verify.
     */
    family: z
      .strictObject({
        ownerBrand: z.string().trim().min(1).max(200),
        subBrands: z.array(z.string().trim().min(1).max(200)).max(100),
      })
      .optional(),
  })
  .refine((input) => !(input.replaceSettings && input.enqueue), {
    message: "Settings correction cannot enqueue scans in the same request",
    path: ["enqueue"],
  });
export const SiteAnalysisApplyResultSchema = z.object({
  created: z.array(z.object({ name: z.string(), brandId: z.uuid(), sourceId: z.uuid() })),
  matched: z.array(z.object({ name: z.string(), brandId: z.uuid(), sourceId: z.uuid() })),
  corrected: z
    .array(
      z.object({
        name: z.string(),
        brandId: z.uuid(),
        sourceId: z.uuid(),
        oldKind: z.enum(["single-brand", "multi-brand"]),
        newKind: z.enum(["single-brand", "multi-brand"]),
      }),
    )
    .optional(),
  skipped: z.array(z.object({ name: z.string(), reason: z.string() })),
  tasks: z.array(SiteAnalysisTaskSchema).optional(),
  notQueued: z.array(z.object({ name: z.string(), reason: z.string() })).optional(),
});
export type SiteAnalysisApplyResult = z.infer<typeof SiteAnalysisApplyResultSchema>;

/**
 * Owner 2026-12-03 (KAN-311): move one DTC source to another capture route and reader platform without a new
 * analysis (e.g. a BigCommerce store from the Codex agent to HTTP sitemap capture). The previous settings are kept in
 * the settings history; the resulting settings are validated by the DTC channel's own schema before they are saved.
 */
export const SetDtcSiteRouteSchema = z.strictObject({
  requestId: z.uuid(),
  sourceId: z.uuid(),
  platform: z.enum(["shopify", "woocommerce", "jsonld", "bigcommerce", "wix", "magento", "custom"]),
  capture: z.enum(["platform", "agent", "http"]),
  /** The sitemap the site's robots.txt names; absent keeps the stored one. */
  sitemapUrl: z.url().max(4096).optional(),
});
export const DtcSiteRouteResultSchema = z.object({
  sourceId: z.uuid(),
  changed: z.boolean(),
  previous: z.record(z.string(), z.unknown()),
  settings: z.record(z.string(), z.unknown()),
});
export type DtcSiteRouteResult = z.infer<typeof DtcSiteRouteResultSchema>;

export interface SiteAnalysisStore {
  create(
    input: z.infer<typeof AnalyzeSiteSchema>,
    limits: SiteAnalysisLimits,
  ): Promise<SiteAnalysis>;
  get(analysisId: string): Promise<SiteAnalysis | null>;
  running(analysisId: string): Promise<void>;
  evidence(analysisId: string, key: string): Promise<void>;
  finish(analysisId: string, result: SiteAnalysisResult): Promise<void>;
  apply(input: z.infer<typeof ApplySiteAnalysisSchema>): Promise<SiteAnalysisApplyResult>;
  tasks?(analysisId: string): Promise<SiteAnalysisTaskProgress[]>;
  setRoute?(
    input: z.infer<typeof SetDtcSiteRouteSchema>,
    validate: (settings: unknown) => void,
  ): Promise<DtcSiteRouteResult>;
}
export interface SiteAnalysisGateway {
  start(analysis: SiteAnalysis): Promise<void>;
  failure(analysisId: string): Promise<string | null>;
}

export class SiteAnalysisService {
  constructor(
    private readonly deps: {
      store: SiteAnalysisStore;
      gateway: SiteAnalysisGateway;
      limits: SiteAnalysisLimits;
      canEnqueue?: boolean;
      /** The DTC channel's settings schema; a route change it refuses is never saved. */
      validateSettings?: (settings: unknown) => void;
    },
  ) {}

  async setRoute(raw: unknown): Promise<DtcSiteRouteResult> {
    const input = SetDtcSiteRouteSchema.parse(raw);
    const { store, validateSettings } = this.deps;
    if (!store.setRoute || !validateSettings) {
      throw siteAnalysisErrors.create("SITE_ANALYSIS.NOT_CONFIGURED");
    }
    return store.setRoute(input, validateSettings);
  }

  async analyze(raw: unknown) {
    const input = AnalyzeSiteSchema.parse(raw);
    const analysis = await this.deps.store.create(input, this.deps.limits);
    await this.deps.gateway.start(analysis);
    return { analysisId: analysis.analysisId };
  }

  async get(analysisId: string): Promise<SiteAnalysis> {
    const analysis = await this.deps.store.get(analysisId);
    if (!analysis) {
      throw siteAnalysisErrors.create("SITE_ANALYSIS.NOT_FOUND");
    }
    if (analysis.state === "queued" || analysis.state === "running") {
      const failure = await this.deps.gateway.failure(analysisId);
      if (failure) {
        const result = { ...analysis, state: "failed" as const, reasons: [failure] };
        await this.deps.store.finish(analysisId, result);
        return result;
      }
    }
    return analysis;
  }

  async apply(raw: unknown): Promise<SiteAnalysisApplyResult> {
    const input = ApplySiteAnalysisSchema.parse(raw);
    if (input.enqueue && !this.deps.canEnqueue) {
      throw siteAnalysisErrors.create("SITE_ANALYSIS.NOT_CONFIGURED");
    }
    const analysis = await this.get(input.analysisId);
    if (
      (analysis.state !== "completed" && analysis.state !== "needs-review") ||
      siteAnalysisLimitsReached(analysis)
    ) {
      throw siteAnalysisErrors.create("SITE_ANALYSIS.NOT_APPLICABLE", {
        details: { state: analysis.state },
      });
    }
    return this.deps.store.apply(input);
  }

  async tasks(analysisId: string) {
    await this.get(analysisId);
    if (!this.deps.store.tasks) {
      throw siteAnalysisErrors.create("SITE_ANALYSIS.NOT_CONFIGURED");
    }
    return { analysisId, tasks: await this.deps.store.tasks(analysisId) };
  }
}
