import crypto from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { mealPlanEntries, mealPlans, recipes } from "@/db/schema";
import { calculatePlanPricingFromDb } from "@/lib/shopping/sync";
import { getActiveStore } from "@/lib/stores/active";

function getIsoMonday(dateStr?: string | null): string {
  const base = dateStr ? new Date(`${dateStr}T12:00:00Z`) : new Date();
  const day = base.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + diffToMonday)
  );
  return monday.toISOString().slice(0, 10);
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const weekParam = url.searchParams.get("week");
  const weekStartDate = getIsoMonday(weekParam);
  const db = getDb();
  const store = getActiveStore(db);
  const now = new Date().toISOString();

  let plan = db
    .select()
    .from(mealPlans)
    .where(eq(mealPlans.weekStartDate, weekStartDate))
    .get();

  if (!plan) {
    const planId = crypto.randomUUID();
    db.insert(mealPlans)
      .values({
        id: planId,
        weekStartDate,
        title: `Week of ${weekStartDate}`,
        status: "active",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    plan = db.select().from(mealPlans).where(eq(mealPlans.id, planId)).get()!;
  }

  const entries = db
    .select({
      entry: mealPlanEntries,
      recipe: recipes,
    })
    .from(mealPlanEntries)
    .innerJoin(recipes, eq(mealPlanEntries.recipeId, recipes.id))
    .where(eq(mealPlanEntries.mealPlanId, plan.id))
    .orderBy(asc(mealPlanEntries.dayOfWeek), asc(mealPlanEntries.sortOrder))
    .all();

  const pricing = calculatePlanPricingFromDb(db, plan.id, store.id);

  return NextResponse.json({
    plan,
    store: {
      id: store.id,
      slug: store.slug,
      name: store.name,
      location: store.location,
    },
    entries: entries.map(({ entry, recipe }) => ({
      id: entry.id,
      mealPlanId: entry.mealPlanId,
      recipeId: entry.recipeId,
      dayOfWeek: entry.dayOfWeek,
      mealSlot: entry.mealSlot,
      servingsOverride: entry.servingsOverride,
      cookedAt: entry.cookedAt,
      sortOrder: entry.sortOrder,
      recipe: {
        id: recipe.id,
        title: recipe.title,
        servings: recipe.servings,
        prepTimeMinutes: recipe.prepTimeMinutes,
        cookTimeMinutes: recipe.cookTimeMinutes,
      },
    })),
    pricing,
  });
}
