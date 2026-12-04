import crypto from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import {
  aisles,
  canonicalIngredients,
  recipeIngredients,
  shoppingListItems,
  storeItems,
} from "@/db/schema";
import { STORE_UNITS } from "@/lib/stores/schema";

const CreateStoreItemSchema = z.object({
  canonicalName: z.string().trim().min(1),
  displayName: z.string().trim().min(1).optional(),
  category: z.string().trim().min(1).default("Other"),
  aisleId: z.string().min(1),
  productName: z.string().trim().min(1),
  packageLabel: z.string().trim().min(1),
  packageQty: z.number().positive(),
  packageUnit: z.enum(STORE_UNITS),
  priceCents: z.number().int().min(0),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: storeId } = await context.params;
    const body = CreateStoreItemSchema.parse(await req.json());
    const db = getDb();
    const now = new Date().toISOString();

    const aisle = db
      .select()
      .from(aisles)
      .where(and(eq(aisles.id, body.aisleId), eq(aisles.storeId, storeId)))
      .get();
    if (!aisle) {
      return NextResponse.json({ error: "Aisle not found for store" }, { status: 404 });
    }

    const normCanonical = body.canonicalName.toLowerCase().replace(/\s+/g, " ");
    const displayName =
      body.displayName?.trim() ||
      normCanonical.replace(/\b\w/g, (c) => c.toUpperCase());

    const result = db.transaction((tx) => {
      let canonical = tx
        .select()
        .from(canonicalIngredients)
        .where(eq(canonicalIngredients.canonicalName, normCanonical))
        .get();

      if (!canonical) {
        const canonicalId = crypto.randomUUID();
        tx.insert(canonicalIngredients)
          .values({
            id: canonicalId,
            canonicalName: normCanonical,
            displayName,
            category: body.category,
            defaultUnit: body.packageUnit,
            aliasesJson: JSON.stringify([normCanonical]),
          })
          .run();
        canonical = tx
          .select()
          .from(canonicalIngredients)
          .where(eq(canonicalIngredients.id, canonicalId))
          .get()!;
      }

      const storeItemId = crypto.randomUUID();
      tx.insert(storeItems)
        .values({
          id: storeItemId,
          storeId,
          aisleId: aisle.id,
          canonicalIngredientId: canonical.id,
          productName: body.productName,
          packageLabel: body.packageLabel,
          packageQty: body.packageQty,
          packageUnit: body.packageUnit,
          priceCents: body.priceCents,
          isPreferred: 1,
          priceSource: "manual",
          receiptAliasesJson: "[]",
          lastPriceUpdatedAt: now,
        })
        .run();

      // Link any existing unlinked recipe ingredients matching this canonical name
      const unlinked = tx
        .select()
        .from(recipeIngredients)
        .where(isNull(recipeIngredients.canonicalIngredientId))
        .all();

      for (const ing of unlinked) {
        if (ing.canonicalNameFallback.trim().toLowerCase() === normCanonical) {
          tx.update(recipeIngredients)
            .set({ canonicalIngredientId: canonical.id })
            .where(eq(recipeIngredients.id, ing.id))
            .run();
        }
      }

      // Also update any unpriced shopping list items matching this name
      const unpricedShop = tx
        .select()
        .from(shoppingListItems)
        .where(
          and(
            eq(shoppingListItems.isUnpriced, 1),
            eq(shoppingListItems.isDismissed, 0)
          )
        )
        .all();

      for (const sItem of unpricedShop) {
        if (
          sItem.canonicalIngredientId === canonical.id ||
          sItem.displayName.trim().toLowerCase() === displayName.toLowerCase() ||
          sItem.displayName.trim().toLowerCase() === normCanonical
        ) {
          tx.update(shoppingListItems)
            .set({
              canonicalIngredientId: canonical.id,
              storeItemId,
              aisleId: aisle.id,
              packageLabel: body.packageLabel,
              unitPriceCents: body.priceCents,
              lineTotalCents: sItem.packagesToBuy * body.priceCents,
              isUnpriced: 0,
              updatedAt: now,
            })
            .where(eq(shoppingListItems.id, sItem.id))
            .run();
        }
      }

      return tx
        .select()
        .from(storeItems)
        .where(eq(storeItems.id, storeItemId))
        .get()!;
    });

    return NextResponse.json({ item: result }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create store item" },
      { status: 400 }
    );
  }
}
