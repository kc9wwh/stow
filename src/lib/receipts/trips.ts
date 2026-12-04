import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import {
  groceryTripItems,
  groceryTrips,
  shoppingLists,
  storeItems,
} from "@/db/schema";
import { normalizeReceiptLabel } from "@/lib/receipts/matcher";
import {
  normalizeReceiptPriceForCatalog,
  type ReceiptPricingBasis,
} from "@/lib/receipts/pricing";

export interface RecordGroceryTripLineInput {
  storeItemId?: string | null;
  rawReceiptLabel: string;
  quantity?: number;
  priceCents: number;
  pricingBasis?: ReceiptPricingBasis;
  unitPriceCents?: number | null;
  weight?: number | null;
  updateCatalogPrice?: boolean;
  learnAlias?: boolean;
}

export interface RecordGroceryTripInput {
  storeId: string;
  shoppingListId?: string | null;
  tripDate: string;
  estimatedTotalCents?: number | null;
  actualTotalCents: number;
  receiptImagePath?: string | null;
  entryMethod?: "receipt_scan" | "manual";
  notes?: string | null;
  userId?: string | null;
  markListCompleted?: boolean;
  lineItems: RecordGroceryTripLineInput[];
  now?: string;
}

export interface RecordGroceryTripResult {
  tripId: string;
  updatedPricesCount: number;
  learnedAliasesCount: number;
}

/**
 * Persists a grocery trip and its line items, normalizing any per-lb/per-oz or
 * multi-unit receipt prices into the matched store item's package pricing.
 */
export function recordGroceryTrip(
  db: BetterSQLite3Database<typeof schema>,
  params: RecordGroceryTripInput
): RecordGroceryTripResult {
  const now = params.now ?? new Date().toISOString();
  const tripId = crypto.randomUUID();
  let updatedPricesCount = 0;
  let learnedAliasesCount = 0;

  db.transaction((tx) => {
    tx.insert(groceryTrips)
      .values({
        id: tripId,
        storeId: params.storeId,
        shoppingListId: params.shoppingListId ?? null,
        tripDate: params.tripDate,
        estimatedTotalCents: params.estimatedTotalCents ?? null,
        actualTotalCents: params.actualTotalCents,
        receiptImagePath: params.receiptImagePath ?? null,
        entryMethod: params.entryMethod ?? "manual",
        notes: params.notes ?? null,
        createdByUserId: params.userId ?? null,
        createdAt: now,
      })
      .run();

    for (const line of params.lineItems) {
      let didUpdatePrice = 0;
      const quantity =
        typeof line.quantity === "number" && Number.isFinite(line.quantity) && line.quantity > 0
          ? line.quantity
          : 1;

      const catalogItem = line.storeItemId
        ? tx
            .select()
            .from(storeItems)
            .where(eq(storeItems.id, line.storeItemId))
            .get()
        : undefined;

      const normalized = normalizeReceiptPriceForCatalog(
        {
          pricingBasis: line.pricingBasis,
          quantity,
          priceCents: line.priceCents,
          unitPriceCents: line.unitPriceCents ?? null,
          weight: line.weight ?? null,
        },
        catalogItem
          ? {
              packageQty: catalogItem.packageQty,
              packageUnit: catalogItem.packageUnit,
            }
          : null
      );

      if (catalogItem) {
        const patch: Record<string, unknown> = {};

        if (line.updateCatalogPrice !== false && !normalized.warning) {
          patch.priceCents = normalized.catalogPriceCents;
          patch.priceSource = "receipt";
          patch.lastPriceUpdatedAt = now;
          didUpdatePrice = 1;
          updatedPricesCount++;
        }

        if (line.learnAlias !== false && line.rawReceiptLabel.trim()) {
          const normAlias = normalizeReceiptLabel(line.rawReceiptLabel);
          let existingAliases: string[] = [];
          try {
            existingAliases = JSON.parse(catalogItem.receiptAliasesJson);
            if (!Array.isArray(existingAliases)) existingAliases = [];
          } catch {
            existingAliases = [];
          }
          if (!existingAliases.includes(normAlias)) {
            existingAliases.push(normAlias);
            patch.receiptAliasesJson = JSON.stringify(existingAliases);
            learnedAliasesCount++;
          }
        }

        if (Object.keys(patch).length > 0) {
          tx.update(storeItems)
            .set(patch)
            .where(eq(storeItems.id, catalogItem.id))
            .run();
        }
      }

      tx.insert(groceryTripItems)
        .values({
          id: crypto.randomUUID(),
          tripId,
          storeItemId: line.storeItemId ?? null,
          rawReceiptLabel: line.rawReceiptLabel,
          quantity,
          priceCents: line.priceCents,
          pricingBasis: normalized.pricingBasis,
          unitPriceCents: normalized.effectiveUnitPriceCents,
          weight: normalized.effectiveWeight,
          priceUpdatedCatalog: didUpdatePrice,
        })
        .run();
    }

    if (params.markListCompleted && params.shoppingListId) {
      tx.update(shoppingLists)
        .set({ status: "completed", updatedAt: now })
        .where(eq(shoppingLists.id, params.shoppingListId))
        .run();
    }
  });

  return {
    tripId,
    updatedPricesCount,
    learnedAliasesCount,
  };
}
