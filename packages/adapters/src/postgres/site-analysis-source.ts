import type { SiteAnalysisApplyResult } from "@crawl-automation/app";
import type { Queryable } from "@crawl-automation/platform";
import type { AnalyzedBrand } from "@crawl-automation/v3-contracts";
import { z } from "zod";
import { insertAnalyzedSettings, replaceAnalyzedSettings } from "./site-analysis-settings.js";

type SourceInput = {
  brand: AnalyzedBrand;
  /** The collection the analysis looked at, before storeCatalog widened it to the whole store. */
  observedUrl: string;
  analysisId: string;
  singleBrand: boolean;
  replaceSettings: boolean;
  /** KAN-253: the brand family whose own site lists this catalog. */
  ownerBrand?: string;
  /** KAN-311 step 2B: HTTP-readable stores start on `http` capture. */
  httpCapture: boolean;
};

/** A correction only looks up existing brand and source identities. */
export async function applyAnalyzedSource(
  tx: Queryable,
  input: SourceInput,
  result: SiteAnalysisApplyResult,
) {
  const { brand, replaceSettings } = input;
  const brandId = replaceSettings
    ? await findBrand(tx, brand.name)
    : await matchBrand(tx, brand.name);
  if (!brandId) {
    result.skipped.push({ name: brand.name, reason: "No existing brand to correct" });
    return;
  }
  // A source stored at the observed collection is the same source; a correction moves it to the whole store.
  const existing = await tx.query<Record<string, unknown>>(
    `SELECT id,channel,url FROM brand_source WHERE brand_id=$1 AND region='US' AND url=ANY($2::text[])
    ORDER BY url=$3 DESC LIMIT 1`,
    [brandId, [brand.catalogUrl, input.observedUrl], brand.catalogUrl],
  );
  if (existing[0]) {
    await matchSource(tx, { ...input, row: existing[0], brandId }, result);
    return;
  }
  if (replaceSettings) {
    result.skipped.push({ name: brand.name, reason: "No existing DTC source to correct" });
    return;
  }
  const sourceId = await insertSource(tx, { ...input, brandId });
  result.created.push({ name: brand.name, brandId, sourceId });
}

async function insertSource(tx: Queryable, input: SourceInput & { brandId: string }) {
  const { brand, brandId, analysisId, singleBrand, httpCapture } = input;
  const sources = await tx.query<Record<string, unknown>>(
    `INSERT INTO brand_source (brand_id,channel,region,url,enabled)
    VALUES ($1,'dtc','US',$2,true) RETURNING id`,
    [brandId, brand.catalogUrl],
  );
  const sourceId = z.uuid().parse(sources[0]?.["id"]);
  const settings = { sourceId, analysisId, brand, singleBrand, httpCapture, ...owner(input) };
  await insertAnalyzedSettings(tx, settings);
  return sourceId;
}

async function matchBrand(tx: Queryable, name: string): Promise<string> {
  await tx.query<Record<string, unknown>>(
    "INSERT INTO brand (name) VALUES ($1) ON CONFLICT (lower(name)) DO NOTHING",
    [name],
  );
  const rows = await tx.query<Record<string, unknown>>(
    "SELECT id FROM brand WHERE lower(name)=lower($1)",
    [name],
  );
  return z.uuid().parse(rows[0]?.["id"]);
}

async function findBrand(tx: Queryable, name: string): Promise<string | null> {
  const rows = await tx.query<Record<string, unknown>>(
    "SELECT id FROM brand WHERE lower(name)=lower($1)",
    [name],
  );
  return rows[0] ? z.uuid().parse(rows[0]["id"]) : null;
}

async function matchSource(
  tx: Queryable,
  input: SourceInput & { row: Record<string, unknown>; brandId: string },
  result: SiteAnalysisApplyResult,
) {
  const { row, brand, brandId, analysisId, singleBrand, replaceSettings, httpCapture } = input;
  if (row["channel"] !== "dtc") {
    result.skipped.push({ name: brand.name, reason: "Existing source belongs to another channel" });
    return;
  }
  const sourceId = z.uuid().parse(row["id"]);
  const settings = { sourceId, analysisId, brand, singleBrand, httpCapture, ...owner(input) };
  if (replaceSettings) {
    const correction = await replaceAnalyzedSettings(tx, settings);
    if (row["url"] !== brand.catalogUrl) {
      await tx.query("UPDATE brand_source SET url=$2 WHERE id=$1", [sourceId, brand.catalogUrl]);
    }
    if (correction) {
      result.corrected?.push({ name: brand.name, brandId, sourceId, ...correction });
    }
    result.matched.push({ name: brand.name, brandId, sourceId });
    return;
  }
  if (!(await insertAnalyzedSettings(tx, settings))) {
    result.skipped.push({
      name: brand.name,
      reason: "Existing source settings conflict; preserved unchanged",
    });
    return;
  }
  result.matched.push({ name: brand.name, brandId, sourceId });
}

function owner(input: Pick<SourceInput, "ownerBrand">) {
  return input.ownerBrand ? { ownerBrand: input.ownerBrand } : {};
}
