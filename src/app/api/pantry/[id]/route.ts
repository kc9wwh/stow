import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { pantryItems } from "@/db/schema";

const PatchPantrySchema = z.object({
  status: z.enum(["in_stock", "running_low", "out_of_stock"]).optional(),
  location: z.enum(["pantry", "fridge", "freezer", "spice_rack", "other"]).optional(),
  notes: z.string().nullable().optional(),
  userId: z.string().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = PatchPantrySchema.parse(await req.json());
    const db = getDb();

    const existing = db.select().from(pantryItems).where(eq(pantryItems.id, id)).get();
    if (!existing) {
      return NextResponse.json({ error: "Pantry item not found" }, { status: 404 });
    }

    const now = new Date().toISOString();
    const updated = {
      status: body.status ?? existing.status,
      location: body.location ?? existing.location,
      notes: body.notes !== undefined ? body.notes : existing.notes,
      updatedByUserId: body.userId ?? existing.updatedByUserId,
      updatedAt: now,
    };

    db.update(pantryItems).set(updated).where(eq(pantryItems.id, id)).run();
    return NextResponse.json({ item: { ...existing, ...updated } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update pantry item" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDb();
  db.delete(pantryItems).where(eq(pantryItems.id, id)).run();
  return NextResponse.json({ ok: true });
}
