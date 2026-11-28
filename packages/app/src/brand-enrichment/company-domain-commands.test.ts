import type { BrandEnrichmentQuestion } from "@crawl-automation/v3-contracts";
import { describe, expect, it, vi } from "vitest";
import { CompanyCorrectionService } from "./company-corrections.js";
import { IdentityAnswerService } from "./identity-answer.js";
import { companies, signal } from "./testing/fakes.js";
import { seededRuns } from "./testing/memory-runs.js";

// Owner 2026-11-28 (KAN-301): looking a company up, adding a domain to it and linking a brand to it are separate
// commands; answering "same" no longer adds the run's found domain (New Age's run found newageskin.care, a skin-care
// shop, while the New Age company is newagenatural.com).
const NEW_AGE = "43da7149-09bd-47c1-95fe-adbde2517c42";
const BRAND = "e9a9f40c-435f-4535-a813-7e8cd46b7dae";
const matched = (companyId: string, companyName = "New Age") => ({
  status: "matched" as const,
  companyId,
  companyName,
  candidates: [],
  reason: "domain",
});

function setup() {
  const fakes = companies();
  const matches = { upsert: vi.fn(async () => undefined), moveCompany: vi.fn(async () => 0) };
  const now = () => new Date("2026-11-28T10:00:00Z");
  return { fakes, matches, now };
}

describe("company commands (owner 2026-11-28)", () => {
  it("finds a domain's company and writes nothing", async () => {
    const { fakes, matches } = setup();
    fakes.resolveDomain.mockResolvedValue(matched(NEW_AGE));
    const runs = (await seededRuns()).runs;
    const service = new CompanyCorrectionService({ companies: fakes, runs, matches });
    expect(await service.findCompany({ domain: "newagenatural.com" }, signal)).toMatchObject({
      companyId: NEW_AGE,
    });
    expect(fakes.addDomains).not.toHaveBeenCalled();
    expect(matches.upsert).not.toHaveBeenCalled();
  });

  it("adds domains to the named company only", async () => {
    const { fakes, matches } = setup();
    const runs = (await seededRuns()).runs;
    const service = new CompanyCorrectionService({ companies: fakes, runs, matches });
    const domains = [{ domain: "hkvitals.com", status: "current" as const }];
    await service.addDomains({ companyId: NEW_AGE, domains, reason: "HealthKart's brand" }, signal);
    expect(fakes.addDomains).toHaveBeenCalledWith({ companyId: NEW_AGE, domains }, signal);
    expect(matches.upsert).not.toHaveBeenCalled();
  });

  it("links a brand through a domain its company already owns, and refuses one no company owns", async () => {
    const { fakes, matches, now } = setup();
    const runs = (await seededRuns()).runs;
    const service = new CompanyCorrectionService({ companies: fakes, runs, matches, now });
    fakes.resolveDomain.mockResolvedValueOnce(matched(NEW_AGE));
    const link = {
      brandId: BRAND,
      domain: "https://www.newagenatural.com/",
      reason: "same seller",
    };
    expect(await service.linkBrand(link, signal)).toMatchObject({
      companyId: NEW_AGE,
      domain: "newagenatural.com",
    });
    expect(matches.upsert).toHaveBeenCalledWith({
      brandId: BRAND,
      status: "matched",
      companyId: NEW_AGE,
      domain: "newagenatural.com",
      matchedBy: "person",
      candidates: [],
      checkedAt: "2026-11-28T10:00:00.000Z",
    });
    expect(fakes.addDomains).not.toHaveBeenCalled();
    await expect(
      service.linkBrand({ ...link, domain: "newageskin.care" }, signal),
    ).rejects.toMatchObject({ code: "BRAND_ENRICHMENT.INVALID_MATCH" });
    expect(matches.upsert).toHaveBeenCalledOnce();
  });
});

describe('identity answer "same" (owner 2026-11-28)', () => {
  async function answer(candidateDomain: string | null, owner = NEW_AGE) {
    const { fakes, matches, now } = setup();
    const store = await seededRuns("marketplace");
    fakes.resolveDomain.mockResolvedValue(matched(owner));
    const question = {
      questionId: "c2f637c9-2aad-4df7-b7fc-c6c02ea0e8bf",
      runId: store.runId,
      kind: "identity",
      state: "open",
      question: {
        brandId: BRAND,
        brandName: "New Age",
        owner: null,
        domain: "newageskin.care",
        website: "https://newageskin.care/",
        candidates: [
          {
            companyId: NEW_AGE,
            name: "New Age",
            domain: candidateDomain,
            productCount: 114,
            why: ["same_name"],
          },
        ],
      },
    } as unknown as BrandEnrichmentQuestion;
    const service = new IdentityAnswerService({ runs: store.runs, companies: fakes, matches, now });
    const result = service.apply(
      question,
      { action: "same", companyId: NEW_AGE, reason: "same seller" },
      signal,
    );
    return { result, fakes, matches };
  }

  it("links through the company's own domain and adds no domain", async () => {
    const { result, fakes, matches } = await answer("newagenatural.com");
    await expect(result).resolves.toEqual({ companyId: NEW_AGE });
    expect(fakes.resolveDomain).toHaveBeenCalledWith("newagenatural.com", signal);
    expect(fakes.addDomains).not.toHaveBeenCalled();
    expect(matches.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: NEW_AGE, domain: "newagenatural.com" }),
    );
  });

  it("refuses a company without a domain, or whose domain is another company's", async () => {
    for (const [domain, owner] of [
      [null, NEW_AGE],
      ["newagenatural.com", "457c64e9-8c4d-4096-a4bb-4b3b8efe619f"],
    ] as const) {
      const { result, matches } = await answer(domain, owner);
      await expect(result).rejects.toMatchObject({ code: "BRAND_ENRICHMENT.INVALID_MATCH" });
      expect(matches.upsert).not.toHaveBeenCalled();
    }
  });
});

describe("createCompany (owner 2026-11-28: no Caregen yet → create Caregen)", () => {
  it("creates a company only when no company owns the website's domain", async () => {
    const { fakes, matches } = setup();
    const runs = (await seededRuns()).runs;
    const service = new CompanyCorrectionService({ companies: fakes, runs, matches });
    const create = {
      name: "Caregen",
      website: "https://www.caregen.co.kr/",
      reason: "ProGsterol's maker",
    };
    await service.createCompany(create, signal);
    expect(fakes.resolveDomain).toHaveBeenCalledWith("caregen.co.kr", signal);
    expect(fakes.create).toHaveBeenCalledWith(
      { name: "Caregen", website: "https://caregen.co.kr", isNutrition: true },
      signal,
    );
    fakes.resolveDomain.mockResolvedValueOnce(matched(NEW_AGE, "Caregen"));
    await expect(service.createCompany(create, signal)).rejects.toMatchObject({
      code: "BRAND_ENRICHMENT.INVALID_MATCH",
    });
    expect(fakes.create).toHaveBeenCalledOnce();
  });
});
