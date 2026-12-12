import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { mealPlans } from "@/db/schema";

const PatchMealPlanSchema = z.object({
  targetBudgetCents: z.number().int().min(0).nullable().optional(),
  title: z.string().trim().min(1).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = PatchMealPlanSchema.parse(await req.json());
    const db = getDb();

    const existing = db
      .select()
      .from(mealPlans)
      .where(eq(mealPlans.id, id))
      .get();
    if (!existing) {
      return NextResponse.json({ error: "Meal plan not found" }, { status: 404 });
    }

    const patch: Partial<typeof mealPlans.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };
    if (body.targetBudgetCents !== undefined) {
      patch.targetBudgetCents = body.targetBudgetCents;
    }
    if (body.title !== undefined) {
      patch.title = body.title;
    }

    db.update(mealPlans).set(patch).where(eq(mealPlans.id, id)).run();
    const updated = db.select().from(mealPlans).where(eq(mealPlans.id, id)).get();
    return NextResponse.json({ plan: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update meal plan" },
      { status: 400 }
    );
  }
}
