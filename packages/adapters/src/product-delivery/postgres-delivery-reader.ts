import type {
  DeliveryProduct,
  DeliverySnapshot,
  ProductDeliveryScan,
  ProductDeliveryReader,
  ProductDeliveryRequest,
  ProductDeliveryHold,
  ProductDeliveryCatalog,
} from "@crawl-automation/app";
import { selectDeliverySettlement } from "@crawl-automation/app";
import { errorCodeOf, type ObjectStore, type Queryable } from "@crawl-automation/platform";
import { z } from "zod";
import { DELIVERY_QUEUE, DELIVERY_SCANS, DELIVERY_HOLDS } from "./delivery-queries.js";
import { DeliveryMaterials } from "./delivery-materials.js";
import {
  DeliveryCollections,
  type CollectedQueue,
  type DeliveryQueueRow as QueueRow,
} from "./delivery-collected.js";
import { PostgresBrandSources } from "../postgres/postgres-brand-sources.js";

interface ScanRow {
  settings: unknown;
  source_id: string;
  scan_id: string;
  state: string;
  started_at: Date | null;
  result: unknown;
}
const ScanResult = z.object({
  full: z.boolean(),
  capped: z.boolean().optional(),
  unresolvedFamilies: z.number(),
  products: z.number(),
  queued: z.number(),
  metrics: z.object({ recent: z.number().optional() }).optional(),
});

export class PostgresDeliveryReader implements ProductDeliveryReader {
  private readonly materials: DeliveryMaterials;
  private readonly collected: DeliveryCollections;
  constructor(private readonly deps: { database: Queryable; objects: Pick<ObjectStore, "read"> }) {
    this.materials = new DeliveryMaterials(deps);
    this.collected = new DeliveryCollections(deps.database);
  }

  /** Site analysis saves the verified catalog in brand_source.url; scans copy that same URL. */
  async catalogs(sourceIds: string[], signal: AbortSignal): Promise<ProductDeliveryCatalog[]> {
    signal.throwIfAborted();
    const sources = await new PostgresBrandSources(this.deps.database).byIds(sourceIds);
    return sources
      .filter((source) => source.channel === "dtc")
      .map((source) => ({ sourceId: source.sourceId, catalogUrl: source.url }));
  }

  async read(request: ProductDeliveryRequest, signal: AbortSignal): Promise<DeliverySnapshot> {
    signal.throwIfAborted();
    // KAN-253: a run reads only its own scans' items; a later run of the same sources is not its delivery.
    const scope = [request.sourceIds, request.scanIds?.length ? request.scanIds : null];
    const queues = await this.deps.database.query<QueueRow>(DELIVERY_QUEUE, scope);
    const scans = await this.deps.database.query<ScanRow>(DELIVERY_SCANS, scope);
    const result: DeliverySnapshot = {
      products: [],
      review: 0,
      pending: 0,
      scans: scans.map(scanOf),
    };
    for (const queue of queues) {
      signal.throwIfAborted();
      if (queue.state === "review") {
        const selected = await this.settlement(queue, [], true);
        result.review += selected.review;
      } else if (queue.state === "completed" && queue.settled_at && queue.outcome === "completed") {
        const collected = await this.collected.of(queue, scope[1] ?? null);
        const selected = await this.settlement(
          collected.queue,
          await this.products(collected, signal),
          false,
        );
        result.products.push(...selected.products);
        result.review += selected.review;
        result.pending += selected.pending;
      } else {
        result.pending += 1;
      }
    }
    return result;
  }

  private async settlement(queue: QueueRow, products: DeliveryProduct[], queueReview: boolean) {
    const holds = await this.deps.database.query<ProductDeliveryHold>(DELIVERY_HOLDS, [
      queue.run_id,
      queue.source_id,
    ]);
    return selectDeliverySettlement({ products, holds, queueReview });
  }

  private async products(
    { queue, rows, notCollected }: CollectedQueue,
    signal: AbortSignal,
  ): Promise<DeliveryProduct[]> {
    const base = queueProduct(queue);
    if (!rows.length) {
      // KAN-259: a SKU the crawl deliberately did not collect is refused with the crawl's reason, not as missing material.
      const problem = notCollected
        ? `PRODUCT_DELIVERY.NOT_COLLECTED: ${notCollected}`
        : "PRODUCT_DELIVERY.MATERIAL_MISSING";
      return [{ ...base, problem }];
    }
    const products: DeliveryProduct[] = [];
    for (const row of rows) {
      try {
        const material = await this.materials.read(row.operation_id, signal);
        products.push({
          ...base,
          operationId: row.operation_id,
          ...material,
          externalId:
            material.collection?.observation.variantId ??
            material.collection?.observation.listingId ??
            base.externalId,
        });
      } catch (error) {
        signal.throwIfAborted();
        products.push({
          ...base,
          operationId: row.operation_id,
          problem: errorCodeOf(error) ?? "PRODUCT_DELIVERY.MATERIAL_MISSING",
        });
      }
    }
    return products;
  }
}

function queueProduct(queue: QueueRow): DeliveryProduct {
  return {
    queueId: queue.item_id,
    batchId: queue.batch_id,
    sourceId: queue.source_id,
    externalId: queue.variant_id ?? queue.listing_id,
    collection: null,
    history: null,
    enrichment: null,
    product: null,
  };
}

function scanOf(row: ScanRow): ProductDeliveryScan {
  const parsed = ScanResult.safeParse(row.result);
  const result = parsed.success
    ? parsed.data
    : {
        full: false,
        unresolvedFamilies: 1,
        products: 0,
        queued: 0,
      };
  return {
    ...siteScope(row.settings),
    sourceId: row.source_id,
    scanId: row.scan_id,
    state: row.state,
    startedAt: row.started_at?.toISOString() ?? null,
    full: result.full,
    capped: result.capped ?? false,
    unresolvedFamilies: result.unresolvedFamilies,
    products: result.products,
    queued: result.queued,
    recent: result.metrics?.recent ?? 0,
  };
}

function siteScope(raw: unknown): Pick<ProductDeliveryScan, "siteKey" | "siteScope"> {
  const settings = z
    .object({
      siteKey: z.string(),
      kind: z.enum(["single-brand", "multi-brand"]).optional(),
      catalogUrl: z.url().optional(),
    })
    .safeParse(raw);
  if (!settings.success) {
    return { siteKey: null, siteScope: "unknown" };
  }
  return {
    siteKey: settings.data.siteKey,
    siteScope: settings.data.kind ?? (settings.data.catalogUrl ? "single-brand" : "unknown"),
  };
}
