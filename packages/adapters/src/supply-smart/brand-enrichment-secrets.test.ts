import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSupplySmartSecrets } from "./brand-enrichment-secrets.js";

async function envFile(extra: string) {
  const path = join(await mkdtemp(join(tmpdir(), "ss-secrets-")), ".env");
  await writeFile(
    path,
    [
      "SUPPLY_SMART_API_KEY=key",
      "SUPPLY_SMART_BIZ_RPC_URL=https://example.test/api/rpc",
      "SUPPLY_SMART_DATABASE_RPC_URL=https://example.test/api/database/rpc",
      extra,
    ].join("\n"),
  );
  return path;
}

describe("Supply Smart secrets file", () => {
  it("keeps the 60 s call limit when the file names none", async () => {
    expect((await loadSupplySmartSecrets(await envFile(""))).timeoutMs).toBe(60_000);
  });

  it("takes the call limit from SUPPLY_SMART_TIMEOUT_MS (KAN-259)", async () => {
    const settings = await loadSupplySmartSecrets(await envFile("SUPPLY_SMART_TIMEOUT_MS=180000"));
    expect(settings.timeoutMs).toBe(180_000);
  });

  it("refuses a call limit outside 1 s to 10 min", async () => {
    await expect(
      loadSupplySmartSecrets(await envFile("SUPPLY_SMART_TIMEOUT_MS=999999")),
    ).rejects.toThrow();
  });
});
