import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { mealPlanEntries, mealPlans } from "@/db/schema";

const AddEntrySchema = z.object({
  recipeId: z.string().min(1),
  dayOfWeek: z.number().int().min(0).max(6).default(0),
  mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]).default("dinner"),
  servingsOverride: z.number().int().positive().nullable().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: mealPlanId } = await context.params;
    const body = AddEntrySchema.parse(await req.json());
    const db = getDb();

    const plan = db.select().from(mealPlans).where(eq(mealPlans.id, mealPlanId)).get();
    if (!plan) {
      return NextResponse.json({ error: "Meal plan not found" }, { status: 404 });
    }

    const id = crypto.randomUUID();
    db.insert(mealPlanEntries)
      .values({
        id,
        mealPlanId,
        recipeId: body.recipeId,
        dayOfWeek: body.dayOfWeek,
        mealSlot: body.mealSlot,
        servingsOverride: body.servingsOverride ?? null,
        cookedAt: null,
        sortOrder: 0,
      })
      .run();

    db.update(mealPlans)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(mealPlans.id, mealPlanId))
      .run();

    return NextResponse.json(
      { entry: db.select().from(mealPlanEntries).where(eq(mealPlanEntries.id, id)).get() },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to add meal" },
      { status: 400 }
    );
  }
}
