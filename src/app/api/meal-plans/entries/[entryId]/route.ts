import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { mealPlanEntries } from "@/db/schema";

const PatchEntrySchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]).optional(),
  servingsOverride: z.number().int().positive().nullable().optional(),
  cooked: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ entryId: string }> }
) {
  try {
    const { entryId } = await context.params;
    const body = PatchEntrySchema.parse(await req.json());
    const db = getDb();

    const existing = db
      .select()
      .from(mealPlanEntries)
      .where(eq(mealPlanEntries.id, entryId))
      .get();
    if (!existing) {
      return NextResponse.json({ error: "Meal entry not found" }, { status: 404 });
    }

    const updated = {
      dayOfWeek: body.dayOfWeek ?? existing.dayOfWeek,
      mealSlot: body.mealSlot ?? existing.mealSlot,
      servingsOverride:
        body.servingsOverride !== undefined
          ? body.servingsOverride
          : existing.servingsOverride,
      cookedAt:
        body.cooked === true
          ? new Date().toISOString()
          : body.cooked === false
            ? null
            : existing.cookedAt,
    };

    db.update(mealPlanEntries)
      .set(updated)
      .where(eq(mealPlanEntries.id, entryId))
      .run();

    return NextResponse.json({ entry: { ...existing, ...updated } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update meal entry" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ entryId: string }> }
) {
  const { entryId } = await context.params;
  const db = getDb();
  db.delete(mealPlanEntries).where(eq(mealPlanEntries.id, entryId)).run();
  return NextResponse.json({ ok: true });
}
