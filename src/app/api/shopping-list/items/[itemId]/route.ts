import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import {
  canonicalIngredients,
  shoppingListItems,
  shoppingLists,
  storeItems,
} from "@/db/schema";
import {
  propagateStoreItemUpdateToActiveListsTx,
  upsertStoreCatalogItemTx,
} from "@/lib/shopping/manual-pricing";
import { recomputeShoppingListTotal } from "@/lib/shopping/sync";

const PatchShopItemSchema = z.object({
  isChecked: z.boolean().optional(),
  checkedByUserId: z.string().nullable().optional(),
  unitPriceCents: z.number().int().min(0).optional(),
  packagesToBuy: z.number().int().positive().optional(),
  aisleId: z.string().nullable().optional(),
  updateCatalog: z.boolean().default(true),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  try {
    const { itemId } = await context.params;
    const body = PatchShopItemSchema.parse(await req.json());
    const db = getDb();

    const existing = db
      .select()
      .from(shoppingListItems)
      .where(eq(shoppingListItems.id, itemId))
      .get();

    if (!existing) {
      return NextResponse.json({ error: "Shopping list item not found" }, { status: 404 });
    }

    const parentList = db
      .select()
      .from(shoppingLists)
      .where(eq(shoppingLists.id, existing.shoppingListId))
      .get();

    const now = new Date().toISOString();
    const unitPriceCents = body.unitPriceCents ?? existing.unitPriceCents;
    const packagesToBuy = body.packagesToBuy ?? existing.packagesToBuy;
    const lineTotalCents = unitPriceCents * packagesToBuy;
    const aisleId = body.aisleId !== undefined ? body.aisleId : existing.aisleId;

    const isChecked =
      body.isChecked !== undefined ? (body.isChecked ? 1 : 0) : existing.isChecked;

    let catalogUpdated = false;

    db.transaction((tx) => {
      let resolvedStoreItemId = existing.storeItemId;
      let resolvedCanonicalId = existing.canonicalIngredientId;
      let resolvedPackageLabel = existing.packageLabel;
      let resolvedAisleId = aisleId;

      // Propagate inline price or aisle edit back to store catalog while standing in the aisle
      if (
        body.updateCatalog &&
        parentList &&
        existing.storeItemId &&
        (body.unitPriceCents !== undefined || body.aisleId !== undefined)
      ) {
        const existingStoreItem = tx
          .select()
          .from(storeItems)
          .where(eq(storeItems.id, existing.storeItemId))
          .get();

        if (existingStoreItem) {
          const catalogPatch: Partial<typeof storeItems.$inferInsert> = {};
          if (body.unitPriceCents !== undefined) {
            catalogPatch.priceCents = body.unitPriceCents;
            catalogPatch.priceSource = "manual";
            catalogPatch.lastPriceUpdatedAt = now;
          }
          if (body.aisleId !== undefined && body.aisleId) {
            catalogPatch.aisleId = body.aisleId;
          }
          if (Object.keys(catalogPatch).length > 0) {
            tx.update(storeItems)
              .set(catalogPatch)
              .where(eq(storeItems.id, existing.storeItemId))
              .run();
            catalogUpdated = true;

            const canonical = tx
              .select()
              .from(canonicalIngredients)
              .where(eq(canonicalIngredients.id, existingStoreItem.canonicalIngredientId))
              .get();

            propagateStoreItemUpdateToActiveListsTx(tx, {
              storeId: parentList.storeId,
              storeItemId: existing.storeItemId,
              canonicalIngredientId: existingStoreItem.canonicalIngredientId,
              displayName: canonical?.displayName,
              canonicalName: canonical?.canonicalName,
              priceCents: body.unitPriceCents,
              aisleId: body.aisleId ?? undefined,
              excludeShoppingListItemId: itemId,
              now,
            });
          }
        }
      } else if (
        body.updateCatalog &&
        parentList &&
        !existing.storeItemId &&
        unitPriceCents > 0 &&
        (body.unitPriceCents !== undefined || body.aisleId !== undefined)
      ) {
        const pkgLabel =
          existing.packageLabel && existing.packageLabel !== "Unpriced (tap to add)"
            ? existing.packageLabel
            : "1 item";

        const upserted = upsertStoreCatalogItemTx(tx, {
          storeId: parentList.storeId,
          productName: existing.displayName.trim(),
          aisleId: aisleId ?? undefined,
          packageLabel: pkgLabel,
          packageQty: 1,
          packageUnit: "each",
          priceCents: unitPriceCents,
          priceSource: "manual",
          existingCanonicalIngredientId: existing.canonicalIngredientId,
          now,
        });

        resolvedStoreItemId = upserted.storeItem.id;
        resolvedCanonicalId = upserted.canonicalId;
        resolvedPackageLabel = upserted.storeItem.packageLabel;
        resolvedAisleId = aisleId ?? upserted.storeItem.aisleId;
        catalogUpdated = true;

        propagateStoreItemUpdateToActiveListsTx(tx, {
          storeId: parentList.storeId,
          storeItemId: upserted.storeItem.id,
          canonicalIngredientId: upserted.canonicalId,
          displayName: upserted.displayName,
          canonicalName: upserted.canonicalName,
          priceCents: unitPriceCents,
          aisleId: resolvedAisleId,
          packageLabel: resolvedPackageLabel,
          excludeShoppingListItemId: itemId,
          now,
        });
      }

      tx.update(shoppingListItems)
        .set({
          isChecked,
          checkedAt:
            body.isChecked === true
              ? now
              : body.isChecked === false
                ? null
                : existing.checkedAt,
          checkedByUserId:
            body.checkedByUserId !== undefined
              ? body.checkedByUserId
              : existing.checkedByUserId,
          storeItemId: resolvedStoreItemId,
          canonicalIngredientId: resolvedCanonicalId,
          packageLabel: resolvedPackageLabel,
          unitPriceCents,
          packagesToBuy,
          lineTotalCents,
          aisleId: resolvedAisleId,
          isUnpriced: unitPriceCents > 0 ? 0 : existing.isUnpriced,
          updatedAt: now,
        })
        .where(eq(shoppingListItems.id, itemId))
        .run();
    });

    const total = recomputeShoppingListTotal(db, existing.shoppingListId);
    const updated = db
      .select()
      .from(shoppingListItems)
      .where(eq(shoppingListItems.id, itemId))
      .get();

    return NextResponse.json({
      item: updated,
      estimatedCheckoutCents: total,
      catalogUpdated,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update item" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const { itemId } = await context.params;
  const db = getDb();

  const existing = db
    .select()
    .from(shoppingListItems)
    .where(eq(shoppingListItems.id, itemId))
    .get();
  if (!existing) {
    return NextResponse.json({ ok: true });
  }

  if (existing.source === "meal_plan") {
    const now = new Date().toISOString();
    db.update(shoppingListItems)
      .set({
        isDismissed: 1,
        dismissedAt: now,
        updatedAt: now,
      })
      .where(eq(shoppingListItems.id, itemId))
      .run();
  } else {
    db.delete(shoppingListItems).where(eq(shoppingListItems.id, itemId)).run();
  }

  const total = recomputeShoppingListTotal(db, existing.shoppingListId);
  return NextResponse.json({ ok: true, estimatedCheckoutCents: total });
}
