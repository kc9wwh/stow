import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import {
  canonicalIngredients,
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
import {
  propagateStoreItemUpdateToActiveListsTx,
  upsertStoreCatalogItemTx,
} from "@/lib/shopping/manual-pricing";
import type { StoreUnit } from "@/lib/stores/schema";

export interface CreateCatalogItemFromReceiptInput {
  productName: string;
  canonicalName?: string;
  aisleId: string;
  packageLabel?: string;
  packageQty?: number;
  packageUnit?: StoreUnit;
}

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
  createCatalogItem?: CreateCatalogItemFromReceiptInput | null;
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
  createdCatalogItemsCount: number;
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
  let createdCatalogItemsCount = 0;

  db.transaction((tx) => {
    // Mark completed BEFORE propagating receipt prices so historical lists retain their totals
    if (params.markListCompleted && params.shoppingListId) {
      tx.update(shoppingLists)
        .set({ status: "completed", updatedAt: now })
        .where(eq(shoppingLists.id, params.shoppingListId))
        .run();
    }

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

      let resolvedStoreItemId = line.storeItemId ?? null;
      let normalized = normalizeReceiptPriceForCatalog(
        {
          pricingBasis: line.pricingBasis,
          quantity,
          priceCents: line.priceCents,
          unitPriceCents: line.unitPriceCents ?? null,
          weight: line.weight ?? null,
        },
        null
      );

      if (!resolvedStoreItemId && line.createCatalogItem) {
        const defaultUnit: StoreUnit =
          line.pricingBasis === "per_lb"
            ? "lb"
            : line.pricingBasis === "per_oz"
              ? "oz"
              : "each";
        const defaultLabel =
          line.pricingBasis === "per_lb"
            ? "1 lb"
            : line.pricingBasis === "per_oz"
              ? "1 oz"
              : "1 item";

        const pkgQty =
          line.createCatalogItem.packageQty && line.createCatalogItem.packageQty > 0
            ? line.createCatalogItem.packageQty
            : 1;
        const pkgUnit = line.createCatalogItem.packageUnit ?? defaultUnit;
        const pkgLabel = line.createCatalogItem.packageLabel?.trim() || defaultLabel;

        const catalogNorm = normalizeReceiptPriceForCatalog(
          {
            pricingBasis: line.pricingBasis,
            quantity,
            priceCents: line.priceCents,
            unitPriceCents: line.unitPriceCents ?? null,
            weight: line.weight ?? null,
          },
          {
            packageQty: pkgQty,
            packageUnit: pkgUnit,
          }
        );

        if (!catalogNorm.warning) {
          normalized = catalogNorm;
          const upserted = upsertStoreCatalogItemTx(tx, {
            storeId: params.storeId,
            productName: line.createCatalogItem.productName,
            canonicalName: line.createCatalogItem.canonicalName,
            aisleId: line.createCatalogItem.aisleId,
            packageLabel: pkgLabel,
            packageQty: pkgQty,
            packageUnit: pkgUnit,
            priceCents: catalogNorm.catalogPriceCents,
            priceSource: "receipt",
            receiptAlias:
              line.learnAlias !== false && line.rawReceiptLabel.trim()
                ? line.rawReceiptLabel
                : null,
            now,
          });

          resolvedStoreItemId = upserted.storeItem.id;
          didUpdatePrice = 1;
          updatedPricesCount++;
          if (upserted.created) createdCatalogItemsCount++;
          if (upserted.learnedAlias) learnedAliasesCount++;

          propagateStoreItemUpdateToActiveListsTx(tx, {
            storeId: params.storeId,
            storeItemId: upserted.storeItem.id,
            canonicalIngredientId: upserted.canonicalId,
            displayName: upserted.displayName,
            canonicalName: upserted.canonicalName,
            priceCents: catalogNorm.catalogPriceCents,
            aisleId: upserted.storeItem.aisleId,
            onlyFillMissingAisle: true,
            packageLabel: upserted.storeItem.packageLabel,
            now,
          });
        }
      } else {
        const catalogItem = resolvedStoreItemId
          ? tx
              .select()
              .from(storeItems)
              .where(eq(storeItems.id, resolvedStoreItemId))
              .get()
          : undefined;

        normalized = normalizeReceiptPriceForCatalog(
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
          const patch: Partial<typeof storeItems.$inferInsert> = {};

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

          if (didUpdatePrice === 1) {
            const canonical = tx
              .select()
              .from(canonicalIngredients)
              .where(eq(canonicalIngredients.id, catalogItem.canonicalIngredientId))
              .get();

            propagateStoreItemUpdateToActiveListsTx(tx, {
              storeId: params.storeId,
              storeItemId: catalogItem.id,
              canonicalIngredientId: catalogItem.canonicalIngredientId,
              displayName: canonical?.displayName,
              canonicalName: canonical?.canonicalName,
              priceCents: normalized.catalogPriceCents,
              aisleId: catalogItem.aisleId,
              onlyFillMissingAisle: true,
              packageLabel: catalogItem.packageLabel,
              now,
            });
          }
        }
      }

      tx.insert(groceryTripItems)
        .values({
          id: crypto.randomUUID(),
          tripId,
          storeItemId: resolvedStoreItemId,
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
  });

  return {
    tripId,
    updatedPricesCount,
    learnedAliasesCount,
    createdCatalogItemsCount,
  };
}
