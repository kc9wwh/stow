import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { canonicalIngredients, storeItems } from "@/db/schema";
import { convertPerLbToCatalogPackageCents } from "@/lib/receipts/pricing";
import { propagateStoreItemUpdateToActiveListsTx } from "@/lib/shopping/manual-pricing";
import { STORE_UNITS } from "@/lib/stores/schema";

const PatchStoreItemSchema = z.object({
  aisleId: z.string().min(1).optional(),
  productName: z.string().min(1).optional(),
  packageLabel: z.string().min(1).optional(),
  packageQty: z.number().positive().optional(),
  packageUnit: z.enum(STORE_UNITS).optional(),
  priceCents: z.number().int().min(0).optional(),
  pricePerLbCents: z.number().int().min(0).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; itemId: string }> }
) {
  try {
    const { id: storeId, itemId } = await context.params;
    const body = PatchStoreItemSchema.parse(await req.json());
    const db = getDb();

    const existing = db
      .select()
      .from(storeItems)
      .where(and(eq(storeItems.id, itemId), eq(storeItems.storeId, storeId)))
      .get();

    if (!existing) {
      return NextResponse.json({ error: "Store item not found" }, { status: 404 });
    }

    const nextPackageQty = body.packageQty ?? existing.packageQty;
    const nextPackageUnit = body.packageUnit ?? existing.packageUnit;
    let nextPriceCents = body.priceCents;

    if (nextPriceCents === undefined && body.pricePerLbCents !== undefined) {
      const converted = convertPerLbToCatalogPackageCents(
        body.pricePerLbCents,
        nextPackageQty,
        nextPackageUnit
      );
      if (converted === null) {
        return NextResponse.json(
          { error: "Per-lb pricing is only supported for weight-based catalog items." },
          { status: 400 }
        );
      }
      nextPriceCents = converted;
    }

    const now = new Date().toISOString();
    const updated = {
      aisleId: body.aisleId ?? existing.aisleId,
      productName: body.productName ?? existing.productName,
      packageLabel: body.packageLabel ?? existing.packageLabel,
      packageQty: nextPackageQty,
      packageUnit: nextPackageUnit,
      priceCents: nextPriceCents ?? existing.priceCents,
      priceSource:
        nextPriceCents !== undefined ? ("manual" as const) : existing.priceSource,
      lastPriceUpdatedAt:
        nextPriceCents !== undefined ? now : existing.lastPriceUpdatedAt,
    };

    db.transaction((tx) => {
      tx.update(storeItems).set(updated).where(eq(storeItems.id, itemId)).run();

      if (
        nextPriceCents !== undefined ||
        body.aisleId !== undefined ||
        body.packageLabel !== undefined
      ) {
        const canonical = tx
          .select()
          .from(canonicalIngredients)
          .where(eq(canonicalIngredients.id, existing.canonicalIngredientId))
          .get();

        propagateStoreItemUpdateToActiveListsTx(tx, {
          storeId,
          storeItemId: itemId,
          canonicalIngredientId: existing.canonicalIngredientId,
          displayName: canonical?.displayName,
          canonicalName: canonical?.canonicalName,
          priceCents: nextPriceCents !== undefined ? updated.priceCents : undefined,
          aisleId: body.aisleId !== undefined ? updated.aisleId : undefined,
          packageLabel:
            body.packageLabel !== undefined ? updated.packageLabel : undefined,
          now,
        });
      }
    });

    return NextResponse.json({ item: { ...existing, ...updated } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update store item" },
      { status: 400 }
    );
  }
}
