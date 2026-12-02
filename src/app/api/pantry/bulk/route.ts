import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { canonicalIngredients, pantryItems } from "@/db/schema";
import { buildCanonicalLookup } from "@/lib/recipes/helpers";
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
    const now = new Date().toISOString();

    const activeStore = getActiveStore(db);
    const lookupCanonical = buildCanonicalLookup(db, activeStore.id);

    const savedCount = db.transaction((tx) => {
      let count = 0;
      for (const entry of body.items) {
        const norm = entry.canonicalName.toLowerCase().replace(/\s+/g, " ");
        let canonicalId = lookupCanonical(entry.canonicalName) ?? lookupCanonical(entry.displayName);

        if (!canonicalId) {
          canonicalId = crypto.randomUUID();
          tx.insert(canonicalIngredients)
            .values({
              id: canonicalId,
              canonicalName: norm,
              displayName: entry.displayName,
              category: entry.location === "spice_rack" ? "Spices" : "Pantry",
              defaultUnit: "each",
              aliasesJson: JSON.stringify([norm]),
            })
            .run();
        }

        const existingPantry = tx
          .select()
          .from(pantryItems)
          .where(eq(pantryItems.canonicalIngredientId, canonicalId))
          .get();

        if (existingPantry) {
          tx.update(pantryItems)
            .set({
              status: entry.status,
              location: entry.location,
              updatedByUserId: body.userId ?? existingPantry.updatedByUserId,
              updatedAt: now,
            })
            .where(eq(pantryItems.id, existingPantry.id))
            .run();
        } else {
          tx.insert(pantryItems)
            .values({
              id: crypto.randomUUID(),
              canonicalIngredientId: canonicalId,
              status: entry.status,
              location: entry.location,
              updatedByUserId: body.userId ?? null,
              updatedAt: now,
            })
            .run();
        }
        count++;
      }
      return count;
    });

    return NextResponse.json({ ok: true, savedCount });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save pantry items" },
      { status: 400 }
    );
  }
}
