import { amazonLabelFormats, labelLanguageOf } from "@crawl-automation/v3-contracts";
import { describe, expect, it } from "vitest";
import { amazonAdapters } from "./adapter.js";
import { amazonProductAddress } from "./address.js";
import { amazonSiteBrandScan } from "./brand-scan.js";
import { amazonBrandSearch } from "./brand-scan-address.js";
import { amazonCommerce } from "./commerce.js";
import { amazonDocument, productRoot } from "./dom.js";
import { parseAmazonProduct } from "./product.js";
import { amazonSalesRank } from "./sales-rank.js";
import { AMAZON_ES, AMAZON_FR, AMAZON_UK, AMAZON_US } from "./site.js";

// KAN-301: markup copied from the amazon.fr page captured 2026-11-27 for Novoma Magnesium Bisglycinate B07DFTD7BW (no
// ?language: amazon.fr answers only in French). The archived pages stay out of git (R2 research/kan301/fr/).
const PRICE_TO_PAY = `<div id="corePriceDisplay_desktop_feature_div"><div class="a-section apex-core-price-identifier">
  <span class="a-price aok-align-center reinventPricePriceToPayMargin priceToPay apex-pricetopay-value" data-a-size="xl" data-a-color="base"><span class="a-offscreen"> </span><span aria-hidden="true"><span class="a-price-whole">12<span class="a-price-decimal">,</span></span><span class="a-price-fraction">67</span><span class="a-price-symbol">€</span></span></span>
</div></div>`;
const location = (line: string) =>
  `<a id="nav-global-location-popover-link"><span id="glow-ingress-line1">${line}</span>
  <span id="glow-ingress-line2">Mettre à jour l’emplacement</span></a>`;
const TITLE = `<span id="productTitle">NOVOMA Magnesium Bisglycinate 300 mg + Taurine + Vitamine B6 | 120 Gélules</span>`;
const byline = (text: string) =>
  `<div id="bylineInfo_feature_div"><a id="bylineInfo" class="a-link-normal" href="/stores/NOVOMA/page/307F462E">${text}</a></div>`;
const REVIEWS = `<div id="averageCustomerReviews"><span id="acrPopover" class="reviewCountTextLinkedHistogram noUnderline" title="4,6 sur 5&nbsp;étoiles"></span>
  <a id="acrCustomerReviewLink"><span id="acrCustomerReviewText" aria-label="6 259 Commentaires" class="a-size-small">(6 259)</span></a></div>`;
const availability = (text: string) =>
  `<div id="availability" class="a-section a-spacing-base a-spacing-top-micro }"> <span class="a-size-medium a-color-success primary-availability-message"> ${text} </span></div>`;
const BADGE = `<div id="socialProofingAsinFaceout_feature_div" class="celwidget"><div class="a-section a-spacing-micro social-proofing-faceout"><span id="social-proofing-faceout-title-tk_bought" class="a-size-small social-proofing-faceout-title-text"><span class="a-text-bold">Plus de 7 k achetés</span> au cours du mois dernier</span></div></div>`;
const DETAILS = `<table id="productDetails_detailBullets_sections1"><tr> <th class="a-color-secondary a-size-base prodDetSectionEntry"> Classement des meilleures ventes d'Amazon </th> <td> <span> <ul class="a-unordered-list a-nostyle a-vertical">  <li><span class="a-list-item"><span>1 661 en Hygiène et Santé (<a href='/gp/bestsellers/hpc/ref=pd_zg_ts_hpc'>Voir les 100 premiers en Hygiène et Santé</a>)</span></span></li>  <li><span class="a-list-item"><span>2 en <a href='/gp/bestsellers/hpc/2796442031/ref=pd_zg_hrsr_hpc'>Magnésium</a></span></span></li>  </ul> </span> </td> </tr></table>`;

function html(
  asin: string,
  page: { line?: string | null; byline?: string; availability?: string } = {},
) {
  const line = page.line === undefined ? "Livraison à 75001 Paris" : page.line;
  return `<html><body>${line === null ? "" : location(line)}<div id="ppd"><input id="ASIN" value="${asin}"><div id="centerCol">${TITLE}${byline(page.byline ?? "Visiter la boutique NOVOMA")}${REVIEWS}${BADGE}</div>${PRICE_TO_PAY}${availability(page.availability ?? "En stock")}</div><div id="prodDetails">${DETAILS}</div></body></html>`;
}

const capturedAt = "2026-11-27T05:20:00.000Z";
const url = "https://www.amazon.fr/dp/B07DFTD7BW";

describe("amazon.fr storefront (KAN-301, 2026-11-27)", () => {
  it("reads the price in euros, the Paris postcode, the rating, review count and sales badge in French", () => {
    const root = productRoot(amazonDocument(html("B07DFTD7BW")));
    const commerce = amazonCommerce(root, "B07DFTD7BW", AMAZON_FR);
    expect(commerce).toMatchObject({
      price: "12.67",
      currency: "EUR",
      priceStatus: "observed",
      rating: "4.6",
      reviewCount: "6259",
      availability: "En stock",
      salesVolume: {
        text: "Plus de 7 k achetés au cours du mois dernier",
        lowerBound: "7000",
        approximate: true,
        period: "past_month",
      },
    });
    expect(commerce.purchaseConditions?.delivery.postalCode).toBe("75001");
  });

  it("reads the French Best Sellers Rank, a space between its thousands", () => {
    expect(amazonSalesRank(amazonDocument(html("B07DFTD7BW")), AMAZON_FR)).toMatchObject({
      rank: 1661,
      category: "Hygiène et Santé",
    });
    // An English storefront's words never read the French row.
    expect(amazonSalesRank(amazonDocument(html("B07DFTD7BW")), AMAZON_ES)).toBeNull();
  });

  it("takes the brand from the byline's store link or brand label", () => {
    for (const [line, brand] of [
      ["Visiter la boutique NOVOMA", "NOVOMA"],
      ["Marque : Nutergia", "Nutergia"],
      ["Marque : VITAVEA BIEN-ETRE", "VITAVEA BIEN-ETRE"],
    ] as const) {
      const parsed = parseAmazonProduct(
        { url, html: html("B07DFTD7BW", { byline: line }), capturedAt },
        AMAZON_FR,
      );
      expect(parsed.evidence.brandRaw).toBe(brand);
    }
  });

  it("reads a product that cannot be bought as unavailable, never priced", () => {
    const page = html("B07DFTD7BW", { availability: "Actuellement indisponible." }).replace(
      PRICE_TO_PAY,
      "",
    );
    expect(
      amazonCommerce(productRoot(amazonDocument(page)), "B07DFTD7BW", AMAZON_FR),
    ).toMatchObject({ price: null, priceStatus: "unavailable" });
  });

  it("is a Review when the page is delivered outside France, and amazon.fr is never asked twice", () => {
    expect(() =>
      parseAmazonProduct(
        { url, html: html("B07DFTD7BW", { line: "Livraison en Allemagne" }), capturedAt },
        AMAZON_FR,
      ),
    ).toThrow(expect.objectContaining({ code: "AMAZON.DELIVERY_ABROAD" }));
    expect(
      amazonAdapters.find((adapter) => adapter.id === "amazon-fr")?.retryOnceOn,
    ).toBeUndefined();
  });

  it("keeps the storefront's addresses to its own host", () => {
    expect(
      amazonProductAddress("https://www.amazon.fr/Novoma-Magnesium/dp/b07dftd7bw", AMAZON_FR),
    ).toEqual({
      url: "https://www.amazon.fr/dp/B07DFTD7BW",
      listingId: "B07DFTD7BW",
      variantId: null,
    });
    expect(() => amazonProductAddress("https://www.amazon.it/dp/B07DFTD7BW", AMAZON_FR)).toThrow();
  });

  it("is its own channel, asked in French, with its own formula family and French labels", () => {
    const adapter = amazonAdapters.find((each) => each.id === "amazon-fr");
    expect(adapter).toMatchObject({
      formulaFamily: "amazon-fr-asin",
      httpPolicy: { origins: ["https://www.amazon.fr"] },
      planning: {
        channel: "amazon-fr",
        parserVersion: "amazon-fr-rendered/1",
        projectionModule: "amazon-fr.http-projection",
      },
    });
    expect(adapter?.httpPolicy).not.toHaveProperty("query");
    expect(adapter?.productUrl?.("b07dftd7bw")).toBe("https://www.amazon.fr/dp/B07DFTD7BW");
    expect(amazonLabelFormats("amazon-fr")).toEqual([
      "us-facts/1",
      "in-nutritional-information/3",
      "fr-food-supplement/1",
    ]);
    expect(labelLanguageOf("amazon-fr")).toBe("fr");
  });
});

describe("amazon.fr brand search (KAN-301, 2026-11-27)", () => {
  const reader = amazonSiteBrandScan(AMAZON_FR);
  // Page 1 of the Nutergia search as amazon.fr printed it: 123 results, page 2 linked with the same filters.
  const next =
    "/s?k=Nutergia&amp;i=hpc&amp;rh=n%3A212045031%2Cp_123%3A431078&amp;s=exact-aware-popularity-rank&amp;page=2&amp;xpid=0fD2AZtZUZpwK&amp;qid=1795751453&amp;ref=sr_pg_2";
  const card = (asin: string, price: string) =>
    `<div data-component-type="s-search-result" data-asin="${asin}"><a href="/x/dp/${asin}"><h2>Nutergia – Magnésium</h2></a>${price}</div>`;
  const priced = `<span class="a-price" data-a-size="xl"><span class="a-offscreen">25,91 €</span></span>`;
  const page = `<html><body>
    <div id="p_123/431078"><input type="checkbox" checked></div>
    <div data-component-type="s-result-info-bar">1-24 sur 123 résultats pour "Nutergia"</div>
    <div class="s-main-slot">${card("B0844WQ12R", priced)}${card("B07ZQ1L3YG", `<span class="a-price a-text-price"><span class="a-offscreen">19,90 €</span></span><span class="a-color-price">Actuellement indisponible.</span>`)}</div>
    <span class="s-pagination-item s-pagination-selected">1</span>
    <a href="${next}" role="button" class="s-pagination-item s-pagination-next s-pagination-button">Suivant</a>
  </body></html>`;

  it("searches Vitamines, minéraux et compléments in hpc, reads the French total and keeps an unpriced card unqueued", () => {
    const source = amazonBrandSearch("Nutergia", "431078", AMAZON_FR);
    expect(source).toBe(
      "https://www.amazon.fr/s?k=Nutergia&i=hpc&rh=n%3A212045031%2Cp_123%3A431078&s=exact-aware-popularity-rank",
    );
    const listing = reader.parsePage({ body: page, url: reader.pageUrl(source, 1), page: 1 });
    expect(listing).toMatchObject({ nextPage: 2, statedTotal: 123, cards: 2 });
    expect(
      listing.products.map((product) => [product.listingId, product.excluded?.basis ?? null]),
    ).toEqual([
      ["B0844WQ12R", null],
      ["B07ZQ1L3YG", "no-price"],
    ]);
  });

  // Owner 2026-12-16: a French brand scan reads four pages (96 products), not two.
  it("reads on past page 2 and stops capped at page 4 while amazon.fr links a fifth", () => {
    const source = amazonBrandSearch("Nutergia", "431078", AMAZON_FR);
    const at = (current: number) =>
      reader.parsePage({
        body: page
          .replace('s-pagination-selected">1<', `s-pagination-selected">${current}<`)
          .replace("page=2&amp;", `page=${current + 1}&amp;`)
          .replace("ref=sr_pg_2", `ref=sr_pg_${current + 1}`),
        url: reader.pageUrl(source, current),
        page: current,
      });
    expect(at(2)).toMatchObject({ nextPage: 3, capped: false });
    expect(at(3)).toMatchObject({ nextPage: 4, capped: false });
    expect(at(4)).toMatchObject({ nextPage: null, capped: true });
  });
});

describe("an unpriced search card (owner 2026-11-27: no price, not collected)", () => {
  const card = (asin: string, price: string) =>
    `<div data-component-type="s-search-result" data-asin="${asin}"><a href="/x/dp/${asin}"><h2>Example</h2></a>${price}</div>`;
  const page = `<html><body>
    <div id="p_123/576086"><input type="checkbox" checked></div>
    <div class="s-main-slot">${card("B09BVX2XS7", '<span class="a-price"><span class="a-offscreen">£12.99</span></span>')}${card("B09LR81NNL", "<span>Currently unavailable.</span>")}</div>
    <span class="s-pagination-item s-pagination-selected">1</span>
  </body></html>`;

  it("stays listed but unqueued on the KAN-301 storefronts, and amazon.com's scans keep it as before", () => {
    const excluded = (site: typeof AMAZON_UK) => {
      const reader = amazonSiteBrandScan(site);
      const source = amazonBrandSearch("Doctor's Best", "576086", site);
      return reader
        .parsePage({ body: page, url: reader.pageUrl(source, 1), page: 1 })
        .products.map((product) => product.excluded?.basis ?? null);
    };
    expect(excluded(AMAZON_UK)).toEqual([null, "no-price"]);
    expect(excluded(AMAZON_US)).toEqual([null, null]);
  });
});
