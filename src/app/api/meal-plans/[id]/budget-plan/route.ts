import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { mealPlans } from "@/db/schema";
import {
  applyBudgetPlanToDb,
  generateBudgetPlanFromDb,
  previewBudgetSelectionFromDb,
} from "@/lib/meal-plan/budget-service";
import { getActiveStore } from "@/lib/stores/active";

const SelectionEntrySchema = z.object({
  recipeId: z.string().min(1),
  dayOfWeek: z.number().int().min(0).max(6).default(0),
  mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]).default("dinner"),
  servingsOverride: z.number().int().positive().nullable().default(null),
});

const BudgetPlanActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("generate"),
    targetBudgetCents: z.number().int().positive(),
    budgetBasis: z.enum(["checkout", "amortized"]).default("checkout"),
    mealCount: z.number().int().min(1).max(14).default(3),
    servingsPerMeal: z.number().int().min(1).max(24).nullable().optional(),
    mode: z.enum(["add", "replace"]).default("replace"),
    pantryFirst: z.boolean().default(true),
    preferTopRated: z.boolean().default(true),
  }),
  z.object({
    action: z.literal("recalculate"),
    targetBudgetCents: z.number().int().min(0),
    budgetBasis: z.enum(["checkout", "amortized"]).default("checkout"),
    mode: z.enum(["add", "replace"]).default("replace"),
    entries: z.array(SelectionEntrySchema),
  }),
  z.object({
    action: z.literal("apply"),
    mode: z.enum(["add", "replace"]).default("replace"),
    targetBudgetCents: z.number().int().min(0).nullable().default(null),
    entries: z.array(SelectionEntrySchema).min(1),
  }),
]);

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: mealPlanId } = await context.params;
    const raw = await req.json();
    const normalized =
      raw && typeof raw === "object" && !("action" in raw)
        ? { action: "generate", ...raw }
        : raw;
    const body = BudgetPlanActionSchema.parse(normalized);

    const db = getDb();
    const plan = db
      .select()
      .from(mealPlans)
      .where(eq(mealPlans.id, mealPlanId))
      .get();
    if (!plan) {
      return NextResponse.json({ error: "Meal plan not found" }, { status: 404 });
    }

    const store = getActiveStore(db);

    if (body.action === "generate") {
      const result = generateBudgetPlanFromDb(db, mealPlanId, store.id, {
        targetBudgetCents: body.targetBudgetCents,
        budgetBasis: body.budgetBasis,
        mealCount: body.mealCount,
        servingsPerMeal: body.servingsPerMeal ?? null,
        mode: body.mode,
        pantryFirst: body.pantryFirst,
        preferTopRated: body.preferTopRated,
      });
      return NextResponse.json(result);
    }

    if (body.action === "recalculate") {
      const preview = previewBudgetSelectionFromDb(
        db,
        mealPlanId,
        store.id,
        body.entries,
        {
          targetBudgetCents: body.targetBudgetCents,
          budgetBasis: body.budgetBasis,
          mode: body.mode,
        }
      );
      return NextResponse.json(preview);
    }

    const applied = applyBudgetPlanToDb(db, mealPlanId, {
      mode: body.mode,
      targetBudgetCents: body.targetBudgetCents,
      entries: body.entries,
    });

    return NextResponse.json({
      ok: true,
      appliedCount: applied.appliedCount,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to process budget meal plan request",
      },
      { status: 400 }
    );
  }
}
