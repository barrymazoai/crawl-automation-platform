import { brandCompanyDomain } from "../product-sync/brand-company-model.js";
import type { SupplySmartCompanies } from "./ports.js";
import { brandEnrichmentErrors } from "./errors.js";

export interface CompanyByDomain {
  domain: string;
  companyId: string;
  companyName: string | null;
}

/**
 * The Supply Smart company a domain already belongs to (read only). A brand is linked to a company through one of the
 * company's own domains, because product delivery finds the company by that domain (owner 2026-11-28: looking a
 * company up and adding a domain to it are separate steps). Refused when the domain is no company's, several
 * companies', or another company's than `expectedCompanyId`.
 */
export async function companyByDomain(
  companies: Pick<SupplySmartCompanies, "resolveDomain">,
  wanted: { domain: string | null; expectedCompanyId?: string },
  signal: AbortSignal,
): Promise<CompanyByDomain> {
  const { domain: raw, expectedCompanyId } = wanted;
  const domain = brandCompanyDomain(raw);
  if (!domain) {
    throw brandEnrichmentErrors.create("BRAND_ENRICHMENT.INVALID_MATCH", {
      details: { domain: raw, reason: "company_domain_unknown" },
    });
  }
  const found = await companies.resolveDomain(domain, signal);
  if (found.status !== "matched" || !found.companyId) {
    throw brandEnrichmentErrors.create("BRAND_ENRICHMENT.INVALID_MATCH", {
      details: { domain, reason: "domain_has_no_company", resolution: found.status },
    });
  }
  if (expectedCompanyId && found.companyId !== expectedCompanyId) {
    throw brandEnrichmentErrors.create("BRAND_ENRICHMENT.INVALID_MATCH", {
      details: { domain, reason: "domain_of_another_company", companyId: found.companyId },
    });
  }
  return { domain, companyId: found.companyId, companyName: found.companyName };
}
