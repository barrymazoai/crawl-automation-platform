import type { CompanyMerge, CompanyRename } from "@crawl-automation/v3-contracts";
import type { z } from "zod";
import type { BrandCompanyRepository } from "../product-sync/ports.js";
import type {
  AddCompanyDomainsSchema,
  CreateCompanySchema,
  FindCompanySchema,
  LinkBrandSchema,
} from "./api-model.js";
import type { BrandEnrichmentRuns, SupplySmartCompanies } from "./ports.js";
import { brandEnrichmentErrors } from "./errors.js";
import { companyByDomain } from "./company-domain.js";
import { brandCompanyDomain } from "../product-sync/brand-company-model.js";

/**
 * Owner-approved corrections of companies the marketplace runs created (owner 2026-10-15). Nothing calls these
 * automatically. A merge is Supply Smart's own `company.mergeCompany` (products, contacts and domains move to the
 * survivor; the source is deleted); our brand matches and runs then point at the survivor, so the product sync sends
 * under it.
 */
export class CompanyCorrectionService {
  constructor(
    private readonly deps: {
      companies: SupplySmartCompanies;
      runs: Pick<BrandEnrichmentRuns, "moveCompany">;
      matches?: Pick<BrandCompanyRepository, "moveCompany" | "upsert">;
      now?: () => Date;
    },
  ) {}

  /** Read only: which Supply Smart company a domain belongs to. */
  findCompany(find: z.infer<typeof FindCompanySchema>, signal = new AbortController().signal) {
    return this.deps.companies.resolveDomain(find.domain, signal);
  }

  /** Adds domains to one company's domain list (owner 2026-11-28: never as a side effect of a lookup or a link). */
  addDomains(
    addition: z.infer<typeof AddCompanyDomainsSchema>,
    signal = new AbortController().signal,
  ) {
    const { companyId, domains } = addition;
    return this.deps.companies.addDomains({ companyId, domains }, signal);
  }

  /** A new visible company with this website; refused when the domain is already a company's (no duplicates). */
  async createCompany(
    create: z.infer<typeof CreateCompanySchema>,
    signal = new AbortController().signal,
  ) {
    const domain = brandCompanyDomain(create.website);
    const found = domain ? await this.deps.companies.resolveDomain(domain, signal) : null;
    if (!domain || found?.status !== "unmatched") {
      throw brandEnrichmentErrors.create("BRAND_ENRICHMENT.INVALID_MATCH", {
        details: { domain, reason: "domain_already_known", resolution: found },
      });
    }
    const website = `https://${domain}`;
    return this.deps.companies.create({ name: create.name, website, isNutrition: true }, signal);
  }

  /** Links our brand to the company that already owns the domain; the company and its domains stay as they are. */
  async linkBrand(link: z.infer<typeof LinkBrandSchema>, signal = new AbortController().signal) {
    if (!this.deps.matches) {
      throw brandEnrichmentErrors.create("BRAND_ENRICHMENT.NOT_CONFIGURED");
    }
    const company = await companyByDomain(this.deps.companies, { domain: link.domain }, signal);
    await this.deps.matches.upsert({
      brandId: link.brandId,
      status: "matched",
      companyId: company.companyId,
      domain: company.domain,
      matchedBy: "person",
      candidates: [],
      checkedAt: (this.deps.now?.() ?? new Date()).toISOString(),
    });
    return { brandId: link.brandId, ...company };
  }

  rename(rename: CompanyRename, signal = new AbortController().signal) {
    return this.deps.companies.rename(rename, signal);
  }

  async merge(merge: CompanyMerge, signal = new AbortController().signal) {
    if (merge.survivorId === merge.sourceId) {
      throw brandEnrichmentErrors.create("BRAND_ENRICHMENT.INVALID_MATCH", {
        details: { reason: "same_company" },
      });
    }
    if (!this.deps.matches) {
      throw brandEnrichmentErrors.create("BRAND_ENRICHMENT.NOT_CONFIGURED");
    }
    const result = await this.deps.companies.merge(merge, signal);
    if (merge.dryRun) {
      return { merge: result, moved: null };
    }
    const matches = await this.deps.matches.moveCompany(merge.sourceId, merge.survivorId);
    const runs = await this.deps.runs.moveCompany(merge.sourceId, merge.survivorId);
    return { merge: result, moved: { matches, runs } };
  }
}
