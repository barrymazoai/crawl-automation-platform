import type { FetchedPage, ParsedProduct } from "@crawl-automation/channels-core";
import {
  ChannelProductEvidenceSchema,
  type ChannelProductEvidence,
} from "@crawl-automation/v3-contracts";
import { amazonProductAddress } from "./address.js";
import { amazonCommerce } from "./commerce.js";
import { locationText } from "./commerce-dom.js";
import {
  amazonDocument,
  pageAsin,
  productRoot,
  textOf,
  type AmazonDocument,
  type AmazonElement,
} from "./dom.js";
import { amazonErrors } from "./errors.js";
import { amazonFacts, amazonFactsHtml } from "./facts.js";
import { extractVariationFamily, type AmazonVariationFamily } from "./family.js";
import { amazonImages } from "./images.js";
import { amazonScriptData } from "./script-data.js";
import { AMAZON_US, type AmazonSite } from "./site.js";

export interface AmazonRendered {
  evidence: ChannelProductEvidence;
  family: AmazonVariationFamily | null;
  capturedAt: string;
}

function titleOf(root: AmazonElement): string {
  const elements = [...root.querySelectorAll("#productTitle")];
  const titles = [...new Set(elements.map(textOf).filter(Boolean))];
  if (titles.length !== 1 || !titles[0]) {
    throw amazonErrors.create("AMAZON.PRODUCT_UNVERIFIED", {
      details: {
        check: titles.length === 0 ? "title-missing" : "title-not-unique",
        titleElementCount: elements.length,
        distinctTitleCount: titles.length,
        pageTitleLength: textOf(root.ownerDocument.querySelector("title")).length,
      },
    });
  }
  return titles[0];
}

/**
 * The byline's brand, with Amazon's UI wrapper removed; never inferred from the title or seller.
 */
function brandOf(root: AmazonElement, site: AmazonSite): string | null {
  const { storeByline, brandByline } = site.words;
  const text = textOf(root.querySelector("#bylineInfo"));
  const brand = text.replace(storeByline, "$1").replace(brandByline, "");
  if (brand) {
    return brand;
  }
  const premium = textOf(
    root.querySelector(
      ":scope > #centerCol > #premiumBylineInfo_feature_div #visitStoreDesktopUrl",
    ),
  );
  return premium.match(storeByline)?.[1] ?? null;
}

function detailsHtml(document: AmazonDocument): string | null {
  return (
    ["feature-bullets", "productDescription"]
      .flatMap((id) => {
        const element = document.getElementById(id);
        return element && textOf(element) ? [element.outerHTML] : [];
      })
      .join("\n") || null
  );
}

function evidenceOf(
  { page, document, root }: { page: FetchedPage; document: AmazonDocument; root: AmazonElement },
  site: AmazonSite,
) {
  const asin = pageAsin(root);
  const data = amazonScriptData(document);
  const family = extractVariationFamily(data, asin);
  const facts = amazonFactsHtml(document);
  const images = amazonImages(root, data, site.imageSize);
  const variants =
    family?.members
      .filter((member) => member.asin !== asin)
      .map((member) => ({
        ...amazonProductAddress(`/dp/${member.asin}`, site),
        title: member.label,
      })) ?? [];
  const evidence = ChannelProductEvidenceSchema.parse({
    codec: "channel-product/1",
    channel: site.channel,
    listingId: asin,
    variantId: null,
    url: amazonProductAddress(page.url, site).url,
    title: titleOf(root),
    brandRaw: brandOf(root, site),
    variantOptions: family?.dimensions ?? [],
    variants,
    detailsHtml: detailsHtml(document),
    factsCandidates: facts
      ? [{ field: "amazon-facts", html: facts, scope: "selected-product" }]
      : [],
    imageCandidates: images,
    warnings: [...data.warnings, ...(images.length ? [] : ["AMAZON.GALLERY_UNVERIFIED"])],
  });
  return { evidence, family, capturedAt: page.capturedAt };
}

/**
 * KAN-243 (2026-11-10): Amazon sets an anonymous visitor's delivery location from the IP, and ScraperAPI does not
 * always give a storefront's own country ("Deliver to South Africa" on half the amazon.com.au pages, "Il tuo indirizzo
 * di consegna: Germania" on 3 of 8 amazon.it pages). Such a page shows no price or another country's, so it is a
 * Review, never read as unavailable. A storefront's own location line names its postal code (amazon.in: 2,642 of
 * 2,645 captures; amazon.co.uk: 26 of 26); a page without a location line (amazon.in's price-hidden layout) is read as
 * before. amazon.com keeps its rules unchanged.
 */
function assertDeliveredHome(root: AmazonElement, site: AmazonSite): void {
  if (site === AMAZON_US) {
    return;
  }
  const location = locationText(root);
  if (location && !(location.match(site.postalCode) ?? []).length) {
    throw amazonErrors.create("AMAZON.DELIVERY_ABROAD", {
      details: { channel: site.channel, location: location.slice(0, 200) },
    });
  }
}

/**
 * Parse archived bytes. A request for a different ASIN still reports this page's own identity to
 * core.
 */
export function parseAmazonProduct(
  page: FetchedPage,
  site: AmazonSite = AMAZON_US,
): ParsedProduct<AmazonRendered> {
  amazonProductAddress(page.url, site);
  const document = amazonDocument(page.html);
  const root = productRoot(document);
  assertDeliveredHome(root, site);
  const rendered = evidenceOf({ page, document, root }, site);
  const { evidence } = rendered;
  return {
    channel: site.channel,
    identity: { listingId: evidence.listingId, variantId: null },
    rendered,
    evidence,
    commerce: amazonCommerce(root, evidence.listingId, site),
    variants: evidence.variants.map(({ title: _title, ...address }) => address),
    facts: amazonFacts(evidence.factsCandidates[0]?.html ?? null),
    categories: [...document.querySelectorAll("#wayfinding-breadcrumbs_feature_div a")]
      .map((link) => textOf(link))
      .filter(Boolean)
      .slice(0, 20),
  };
}
