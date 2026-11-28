import {
  ChannelRegistry,
  HttpCapture,
  ProductCapture,
  ProductSourcePlans,
  ScraperApiPages,
  type PlanSettings,
} from "@crawl-automation/channels-core";
import type { ScraperApiRequest } from "@crawl-automation/platform";
import { amazonLabelFormats, labelLanguageOf } from "@crawl-automation/v3-contracts";
import { describe, expect, it, vi } from "vitest";
import { amazonAdapters, amazonSiteAdapter } from "./adapter.js";
import { amazonBrandSearch } from "./brand-scan-address.js";
import { amazonCommerce } from "./commerce.js";
import { amazonDocument, productRoot } from "./dom.js";
import { AMAZON_ES, AMAZON_IT, type AmazonSite } from "./site.js";

// KAN-301: markup copied from the amazon.it pages captured 2026-11-27 with ?language=en_GB for Equilibra Collagen Q10
// B0B133BLXN (Milan) and Enervit Maltodextrine B009AXWS8A ("Deliver to Germany"). The archived pages stay out of git
// (R2 research/kan301/it/).
const PRICE_TO_PAY = `<div id="corePriceDisplay_desktop_feature_div"><div class="a-section apex-core-price-identifier">
  <span class="a-price aok-align-center reinventPricePriceToPayMargin priceToPay apex-pricetopay-value" data-a-size="xl" data-a-color="base"><span class="a-offscreen"> </span><span aria-hidden="true"><span class="a-price-symbol">€</span><span class="a-price-whole">11<span class="a-price-decimal">.</span></span><span class="a-price-fraction">31</span></span></span>
</div></div>`;
const location = (line: string) =>
  `<a id="nav-global-location-popover-link"><span id="glow-ingress-line1">${line}</span>
  <span id="glow-ingress-line2">Update location</span></a>`;
const BADGE = `<div id="socialProofingAsinFaceout_feature_div"><span class="a-size-small"><span class="a-text-bold">1K+ bought</span> in past month</span></div>`;
const html = (asin: string, line: string) =>
  `<html><body>${location(line)}<div id="ppd"><input id="ASIN" value="${asin}"><span id="productTitle">Equilibra Collagen Q10 Hyaluronic Acid, 90 Tablets</span><div id="bylineInfo_feature_div"><a id="bylineInfo">Brand: Equilibra</a></div>${BADGE}${PRICE_TO_PAY}</div></body></html>`;

describe("amazon.it storefront (KAN-301, 2026-11-27)", () => {
  it("reads the English page: euro price, Milan postcode and the monthly badge", () => {
    const root = productRoot(amazonDocument(html("B0B133BLXN", "Delivering to Milan 20153")));
    const commerce = amazonCommerce(root, "B0B133BLXN", AMAZON_IT);
    expect(commerce).toMatchObject({
      price: "11.31",
      currency: "EUR",
      priceStatus: "observed",
      salesVolume: { lowerBound: "1000", period: "past_month" },
    });
    expect(commerce.purchaseConditions?.delivery.postalCode).toBe("20153");
  });

  it("is its own channel, asked in English, with its own formula family and Italian labels", () => {
    const adapter = amazonAdapters.find((each) => each.id === "amazon-it");
    expect(adapter).toMatchObject({
      formulaFamily: "amazon-it-asin",
      httpPolicy: { origins: ["https://www.amazon.it"], query: { language: "en_GB" } },
      retryOnceOn: ["AMAZON.DELIVERY_ABROAD"],
      planning: { channel: "amazon-it", parserVersion: "amazon-it-rendered/1" },
    });
    expect(amazonLabelFormats("amazon-it")).toEqual([
      "us-facts/1",
      "in-nutritional-information/3",
      "it-food-supplement/1",
    ]);
    expect(labelLanguageOf("amazon-it")).toBe("it");
    expect(amazonBrandSearch("Polase", "431371", AMAZON_IT)).toBe(
      "https://www.amazon.it/s?k=Polase&i=hpc&rh=n%3A4327246031%2Cp_123%3A431371&s=exact-aware-popularity-rank&language=en_GB",
    );
  });
});

const settings: PlanSettings = {
  text: {
    schemaVersion: 1,
    module: "codex.text",
    implementationVersion: "codex-text/2",
    policyVersion: "anchored/2",
    resultSchemaVersion: 2,
    configFingerprint: "a".repeat(64),
  },
  ocr: {
    schemaVersion: 1,
    module: "ocr.file",
    implementationVersion: "1",
    policyVersion: "1",
    resultSchemaVersion: 2,
    configFingerprint: "b".repeat(64),
  },
  visionConfigFingerprint: "c".repeat(64),
  egressId: "scraperapi-test/1",
  factsPolicy: "text-facts-first/1",
};

class Memory {
  readonly data = new Map<string, Uint8Array>();
  async read(key: string) {
    return this.data.get(key) ?? null;
  }
  async create(key: string, bytes: Uint8Array) {
    if (this.data.has(key)) {
      return "exists" as const;
    }
    this.data.set(key, Buffer.from(bytes));
    return "created" as const;
  }
}

class MemoryPublication {
  readonly local = new Memory();
  readonly remote = new Memory();
  async retain(key: string, bytes: Uint8Array) {
    await this.local.create(key, bytes);
  }
  async publish(key: string, bytes: Uint8Array) {
    await this.retain(key, bytes);
    await this.remote.create(key, bytes);
  }
}

/** Fake provider answering the given pages in turn; never downloads or uses credentials. */
function captureSetup(site: AmazonSite, answers: string[]) {
  const client = {
    provider: "scraperapi-sync/1" as const,
    get: vi.fn(async (input: ScraperApiRequest) => ({
      status: 200,
      url: input.target,
      contentType: "text/html; charset=utf-8",
      contentEncoding: null,
      bytes: Buffer.from(
        answers[Math.min(client.get.mock.calls.length - 1, answers.length - 1)] ?? "",
      ),
      creditCost: 5,
    })),
  };
  const pages = new ScraperApiPages(client, {
    routeId: "test-route",
    egressId: "scraperapi-test/1",
    defaults: {
      countryCode: site.channel.slice(-2),
      sessionNumber: null,
      render: false,
      premium: false,
    },
    channels: {},
  });
  const publication = new MemoryPublication();
  const capture = new ProductCapture({
    registry: new ChannelRegistry([amazonSiteAdapter(site)]),
    http: new HttpCapture(pages),
    publication,
    sourcePlans: new ProductSourcePlans(publication, settings),
  });
  const request = {
    runId: "8b0c6a52-3a47-4f5b-9a4e-4c3c1f0a9d11",
    channel: site.channel,
    url: `${site.origin}/dp/B009AXWS8A`,
    brandId: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    sourceId: "1a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    operationId: `${site.channel}-delivery-test`,
  };
  return { capture, client, request, remote: publication.remote };
}

describe("amazon.it page delivered abroad (owner 2026-11-27: asked once more in a new session)", () => {
  const abroad = html("B009AXWS8A", "Deliver to Germany");
  const home = html("B009AXWS8A", "Delivering to Milan 20121");

  it("asks once more in a new session and keeps both originals when the first page went to Germany", async () => {
    const setup = captureSetup(AMAZON_IT, [abroad, home]);
    const result = await setup.capture.capture(setup.request, AbortSignal.timeout(10_000));
    expect(result.status).toBe("captured");
    expect(setup.client.get).toHaveBeenCalledTimes(2);
    expect(setup.client.get.mock.calls[0]?.[0].options.sessionNumber).toBeNull();
    expect(setup.client.get.mock.calls[1]?.[0].options.sessionNumber).not.toBeNull();
    const originals = [...setup.remote.data.keys()].filter((key) => key.endsWith(".html"));
    expect(originals).toHaveLength(2);
  });

  it("is a Review after the second page also went abroad, never a third request", async () => {
    const setup = captureSetup(AMAZON_IT, [abroad, abroad, home]);
    await expect(
      setup.capture.capture(setup.request, AbortSignal.timeout(10_000)),
    ).rejects.toMatchObject({ code: "AMAZON.DELIVERY_ABROAD" });
    expect(setup.client.get).toHaveBeenCalledTimes(2);
  });

  it("is never asked again on a storefront that does not opt in (amazon.es)", async () => {
    const page = (line: string) => html("B009AXWS8A", line);
    const setup = captureSetup(AMAZON_ES, [
      page("Deliver to Germany"),
      page("Delivering to Madrid 28071"),
    ]);
    await expect(
      setup.capture.capture(setup.request, AbortSignal.timeout(10_000)),
    ).rejects.toMatchObject({ code: "AMAZON.DELIVERY_ABROAD" });
    expect(setup.client.get).toHaveBeenCalledTimes(1);
  });
});
