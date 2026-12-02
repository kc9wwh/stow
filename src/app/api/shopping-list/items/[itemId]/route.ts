import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { shoppingListItems, storeItems } from "@/db/schema";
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

    const now = new Date().toISOString();
    const unitPriceCents = body.unitPriceCents ?? existing.unitPriceCents;
    const packagesToBuy = body.packagesToBuy ?? existing.packagesToBuy;
    const lineTotalCents = unitPriceCents * packagesToBuy;
    const aisleId = body.aisleId !== undefined ? body.aisleId : existing.aisleId;

    const isChecked =
      body.isChecked !== undefined ? (body.isChecked ? 1 : 0) : existing.isChecked;

    db.transaction((tx) => {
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
          unitPriceCents,
          packagesToBuy,
          lineTotalCents,
          aisleId,
          isUnpriced:
            body.unitPriceCents !== undefined && body.unitPriceCents > 0
              ? 0
              : existing.isUnpriced,
          updatedAt: now,
        })
        .where(eq(shoppingListItems.id, itemId))
        .run();

      // Propagate inline price or aisle edit back to store catalog while standing in the aisle
      if (
        body.updateCatalog &&
        existing.storeItemId &&
        (body.unitPriceCents !== undefined || body.aisleId !== undefined)
      ) {
        const catalogPatch: Record<string, unknown> = {};
        if (body.unitPriceCents !== undefined) {
          catalogPatch.priceCents = body.unitPriceCents;
          catalogPatch.priceSource = "manual";
          catalogPatch.lastPriceUpdatedAt = now;
        }
        if (body.aisleId !== undefined && body.aisleId) {
          catalogPatch.aisleId = body.aisleId;
        }
        tx.update(storeItems)
          .set(catalogPatch)
          .where(eq(storeItems.id, existing.storeItemId))
          .run();
      }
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
