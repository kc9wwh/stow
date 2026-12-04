import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { upsertBulkPantryItems } from "@/lib/pantry/bulk";
import { getActiveStore } from "@/lib/stores/active";

const BulkPantrySchema = z.object({
  userId: z.string().optional(),
  items: z
    .array(
      z.object({
        canonicalName: z.string().trim().min(1),
        displayName: z.string().trim().min(1),
        location: z
          .enum(["pantry", "fridge", "freezer", "spice_rack", "other"])
          .default("spice_rack"),
        status: z
          .enum(["in_stock", "running_low", "out_of_stock"])
          .default("in_stock"),
      })
    )
    .min(1),
});

export async function POST(req: Request) {
  try {
    const body = BulkPantrySchema.parse(await req.json());
    const db = getDb();
    const activeStore = getActiveStore(db);
    const savedCount = upsertBulkPantryItems(db, activeStore.id, body.items, body.userId);

    return NextResponse.json({ ok: true, savedCount });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save pantry items" },
      { status: 400 }
    );
  }
}
