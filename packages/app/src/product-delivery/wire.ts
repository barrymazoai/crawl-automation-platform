import type {
  CrossMarketField,
  LabelCollectedProduct,
  ProductListingDateFields,
} from "@crawl-automation/v3-contracts";

export interface DeliveryRun {
  runId: string;
  channel: "dtc" | "amazon" | "gnc" | "swanson" | "wholefoods" | "costco";
  /** KAN-243: the Amazon storefront other than amazon.com (absent = amazon.com, every US request as before). */
  marketplace?: string;
  scope: "full" | "partial";
  siteKey?: string;
  companyDomain?: string;
  startedAt: string;
  source: string;
}
export interface DeliveryImage {
  clientRef: string;
  url: string;
  role?: string;
}
export interface DeliveryListing {
  externalId: string;
  /** KAN-243: as on the run; Supply Smart keys the listing by (channel, country, externalId). */
  marketplace?: string;
  sourceUrl: string;
  productUrl: string;
  siteKey?: string;
  productName: string;
  titleRaw: string;
  brandName?: string;
  baseName?: string;
  productForm?: string;
  healthFunctions?: string[];
  mainIngredients?: string[];
  variant?: Record<string, string | { value: number; unit: string }>;
  variantConfidence?: number;
  variantSource?: "ai_extract" | "channel_attrs" | "manual";
  gtin?: string;
  price?: string | undefined;
  currency?: string | undefined;
  inStock?: boolean | undefined;
  listPrice?: string | undefined;
  rating?: number | undefined;
  reviewCount?: number | undefined;
  salesRank?: number | undefined;
  unitsSold?: number | undefined;
  unitsSoldPeriod?: "trailing_30d" | "monthly" | "lifetime" | "unknown" | undefined;
  extras: Record<string, unknown>;
  attrsRaw: Record<string, unknown>;
}
export interface DeliveryItem extends DeliveryListing, ProductListingDateFields {
  clientRef: string;
  /** KAN-243: the cross-market verdict; on the observation batch item only, never in a label request. */
  crossMarket?: CrossMarketField;
  /** For animals (true) or people (false) (owner 2026-12-29); on the observation batch item only, never in a label request. */
  isPet?: boolean;
  domain: string;
  capturedAt: string;
  images: DeliveryImage[];
}
export interface DeliveryLabelContent {
  codec: string;
  formula: LabelCollectedProduct["formula"];
  otherIngredients: LabelCollectedProduct["otherIngredients"];
  formulaComplete: boolean;
  ingredientsComplete: boolean;
  warnings: LabelCollectedProduct["warnings"];
  exclusions: never[];
  issues: never[];
}
export interface DeliveryLabel {
  schemaVersion: 1;
  submitter: { namespace: string; operationId: string };
  observation: Omit<LabelCollectedProduct["observation"], "schemaVersion"> & { capturedAt: string };
  company: { domain: string; expectedCompanyId?: string };
  channel: "dtc" | "amazon" | "gnc" | "swanson" | "wholefoods" | "costco";
  source: string;
  listing: DeliveryListing;
  images: DeliveryImage[];
  label: {
    content: DeliveryLabelContent;
    evidence: Record<string, unknown>;
    confidence: number;
  };
}
export interface MappedDelivery {
  item: DeliveryItem;
  label: DeliveryLabel;
}
