import type { CommerceEvidence, FactsText } from "../adapter.js";

/** Owner 2026-12-03 (KAN-311): BigCommerce and Wix stores are read over HTTP from their sitemaps and product pages. */
export type StorePlatform =
  "shopify" | "woocommerce" | "jsonld" | "bigcommerce" | "wix" | "magento";
export type JsonObject = Record<string, unknown>;

/** A caller supplies the DOM; readers never fetch a page or execute its scripts. */
export interface PlatformContext {
  url: string;
  siteKey: string;
  imageOrigins: readonly string[];
  productSelector?: string;
}

export interface PlatformVariant {
  id: string;
  title: string | null;
  url: string;
  price: string | null;
  availability: string | null;
  image: string | null;
}

export interface PlatformProduct {
  platform: StorePlatform;
  productId: string;
  url: string;
  title: string;
  brandRaw: string | null;
  selectedVariantId: string | null;
  variants: PlatformVariant[];
  commerce: CommerceEvidence;
  detailsHtml: string | null;
  facts: FactsText;
  factsHtml: string | null;
  images: string[];
  /** How the store files the product (Shopify product type and tags); absent when it states none. */
  categories?: string[];
  /** Shopify product type alone, kept separate from free-form tags. */
  storeType?: string;
}

export interface PlatformCatalog {
  products: {
    url: string;
    productId: string | null;
    title: string | null;
    brandRaw: string | null;
  }[];
  nextUrl: string | null;
  empty: boolean;
}
