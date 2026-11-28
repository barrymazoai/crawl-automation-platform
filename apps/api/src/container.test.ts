import { amazonAdapter, amazonInAdapter } from "@crawl-automation/channel-amazon";
import { createLogger, type TemporalClient } from "@crawl-automation/platform";
import { describe, expect, it } from "vitest";
import { ApiConfigSchema } from "./config.js";
import { assembleContainer } from "./container.js";
import productionShaped from "./fixtures/api-config.json" with { type: "json" };
import { channelRegistry } from "./resources/channel-registry.js";

describe("API composition root", () => {
  it("builds every registered part without a dependency cycle", () => {
    // Every optional section is present in the fixture, so every part is built.
    const config = ApiConfigSchema.parse(productionShaped);
    const temporal = { client: {}, connection: {} } as unknown as TemporalClient;
    const log = createLogger({ name: "api-test", level: "error" });
    const container = assembleContainer({ config, log, temporal });
    for (const name of Object.keys(container.registrations)) {
      expect(() => container.resolve(name as never), name).not.toThrow();
    }
  });

  it("registers the Amazon adapter for HTTP capture alongside Swanson and GNC", () => {
    const registry = channelRegistry();
    expect(registry.channels()).toEqual([
      "swanson",
      "gnc",
      "amazon",
      "amazon-in",
      "amazon-uk",
      "amazon-ca",
      "amazon-de",
      "amazon-es",
      "amazon-fr",
      "amazon-it",
      "wholefoods",
      "costco",
      "dtc",
    ]);
    expect(registry.forCapture("amazon", "http")).toBe(amazonAdapter);
    expect(registry.forCapture("amazon-in", "http")).toBe(amazonInAdapter);
    expect(registry.forCapture("amazon-uk", "http").planning?.channel).toBe("amazon-uk");
    expect(registry.forCapture("amazon-ca", "http").planning?.channel).toBe("amazon-ca");
    expect(registry.forCapture("amazon-de", "http").planning?.channel).toBe("amazon-de");
    expect(registry.forCapture("amazon-es", "http").planning?.channel).toBe("amazon-es");
    expect(registry.forCapture("amazon-fr", "http").planning?.channel).toBe("amazon-fr");
    expect(registry.forCapture("amazon-it", "http").planning?.channel).toBe("amazon-it");
    expect(registry.forCapture("dtc", "browser").planning?.channel).toBe("dtc");
    expect(() => registry.forCapture("dtc", "http")).toThrow();
    expect(
      registry.get("amazon").productAddress("https://www.amazon.com/dp/B012345678"),
    ).toMatchObject({ listingId: "B012345678", variantId: null });
  });

  it("wires archived originals without paid-capture configuration and refuses R2 writes", async () => {
    const config = ApiConfigSchema.parse({ ...productionShaped, evidence: undefined });
    const temporal = { client: {}, connection: {} } as unknown as TemporalClient;
    const log = createLogger({ name: "original-test", level: "error" });
    const { cradle } = assembleContainer({ config, temporal, log });
    expect(cradle.originals).toBeDefined();
    expect(cradle.storageReaders).not.toBeNull();
    await expect(
      cradle.storageReaders?.objects.create(
        "forbidden.html",
        Buffer.from("html"),
        "text/html",
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "API.READ_ONLY_STORAGE" });
    cradle.storageReaders?.close();
  });
});
