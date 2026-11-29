import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { storeItems } from "@/db/schema";
import { STORE_UNITS } from "@/lib/stores/schema";

const PatchStoreItemSchema = z.object({
  aisleId: z.string().min(1).optional(),
  productName: z.string().min(1).optional(),
  packageLabel: z.string().min(1).optional(),
  packageQty: z.number().positive().optional(),
  packageUnit: z.enum(STORE_UNITS).optional(),
  priceCents: z.number().int().min(0).optional(),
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

    const now = new Date().toISOString();
    const updated = {
      aisleId: body.aisleId ?? existing.aisleId,
      productName: body.productName ?? existing.productName,
      packageLabel: body.packageLabel ?? existing.packageLabel,
      packageQty: body.packageQty ?? existing.packageQty,
      packageUnit: body.packageUnit ?? existing.packageUnit,
      priceCents: body.priceCents ?? existing.priceCents,
      priceSource:
        body.priceCents !== undefined ? ("manual" as const) : existing.priceSource,
      lastPriceUpdatedAt:
        body.priceCents !== undefined ? now : existing.lastPriceUpdatedAt,
    };

    db.update(storeItems).set(updated).where(eq(storeItems.id, itemId)).run();
    return NextResponse.json({ item: { ...existing, ...updated } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update store item" },
      { status: 400 }
    );
  }
}
