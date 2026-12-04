import crypto from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { canonicalIngredients, pantryItems } from "@/db/schema";
import { buildCanonicalLookup } from "@/lib/recipes/helpers";
import { getActiveStore } from "@/lib/stores/active";

const UpsertPantryItemSchema = z.object({
  canonicalIngredientId: z.string().optional(),
  name: z.string().trim().min(1).optional(),
  status: z.enum(["in_stock", "running_low", "out_of_stock"]).default("in_stock"),
  location: z
    .enum(["pantry", "fridge", "freezer", "spice_rack", "other"])
    .default("pantry"),
  userId: z.string().optional(),
  notes: z.string().optional(),
});

export async function GET() {
  const db = getDb();
  const rows = db
    .select({
      pantry: pantryItems,
      canonical: canonicalIngredients,
    })
    .from(pantryItems)
    .innerJoin(
      canonicalIngredients,
      eq(pantryItems.canonicalIngredientId, canonicalIngredients.id)
    )
    .orderBy(asc(canonicalIngredients.displayName))
    .all();

  const allCanonical = db
    .select()
    .from(canonicalIngredients)
    .orderBy(asc(canonicalIngredients.displayName))
    .all();

  return NextResponse.json({
    items: rows.map(({ pantry, canonical }) => ({
      id: pantry.id,
      canonicalIngredientId: pantry.canonicalIngredientId,
      canonicalName: canonical.canonicalName,
      displayName: canonical.displayName,
      category: canonical.category,
      status: pantry.status,
      location: pantry.location,
      updatedAt: pantry.updatedAt,
      notes: pantry.notes,
    })),
    canonicalIngredients: allCanonical,
  });
}

export async function POST(req: Request) {
  try {
    const body = UpsertPantryItemSchema.parse(await req.json());
    const db = getDb();
    const now = new Date().toISOString();

    let canonicalId = body.canonicalIngredientId;

    if (!canonicalId) {
      if (!body.name) {
        return NextResponse.json(
          { error: "Provide canonicalIngredientId or name" },
          { status: 400 }
        );
      }
      const norm = body.name.trim().toLowerCase().replace(/\s+/g, " ");
      const activeStore = getActiveStore(db);
      const lookupCanonical = buildCanonicalLookup(db, activeStore.id);
      const matchedId =
        lookupCanonical(body.name) ??
        db
          .select({ id: canonicalIngredients.id })
          .from(canonicalIngredients)
          .where(eq(canonicalIngredients.canonicalName, norm))
          .get()?.id;

      if (matchedId) {
        canonicalId = matchedId;
      } else {
        canonicalId = crypto.randomUUID();
        const displayName = body.name
          .trim()
          .replace(/\b\w/g, (c) => c.toUpperCase());
        db.insert(canonicalIngredients)
          .values({
            id: canonicalId,
            canonicalName: norm,
            displayName,
            category: body.location === "spice_rack" ? "Spices" : "Pantry",
            defaultUnit: "each",
            aliasesJson: JSON.stringify([norm]),
          })
          .run();
      }
    }

    const existing = db
      .select()
      .from(pantryItems)
      .where(eq(pantryItems.canonicalIngredientId, canonicalId))
      .get();

    if (existing) {
      db.update(pantryItems)
        .set({
          status: body.status,
          location: body.location,
          updatedByUserId: body.userId ?? existing.updatedByUserId,
          updatedAt: now,
          notes: body.notes ?? existing.notes,
        })
        .where(eq(pantryItems.id, existing.id))
        .run();

      return NextResponse.json({
        item: db.select().from(pantryItems).where(eq(pantryItems.id, existing.id)).get(),
      });
    }

    const id = crypto.randomUUID();
    db.insert(pantryItems)
      .values({
        id,
        canonicalIngredientId: canonicalId,
        status: body.status,
        location: body.location,
        updatedByUserId: body.userId ?? null,
        updatedAt: now,
        notes: body.notes ?? null,
      })
      .run();

    return NextResponse.json(
      { item: db.select().from(pantryItems).where(eq(pantryItems.id, id)).get() },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save pantry item" },
      { status: 400 }
    );
  }
}
