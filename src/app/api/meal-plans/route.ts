import crypto from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { mealPlanEntries, mealPlans, recipes } from "@/db/schema";
import {
  getOrderedDayNamesForWeekStartDate,
  getWeekStartIso,
  isValidIsoDate,
} from "@/lib/format";
import { getWeekStartDaySetting } from "@/lib/settings/week-start";
import { calculatePlanPricingFromDb } from "@/lib/shopping/sync";
import { getActiveStore } from "@/lib/stores/active";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const weekParam = url.searchParams.get("week");
  const db = getDb();
  const weekStartDay = getWeekStartDaySetting(db);
  const weekStartDate = isValidIsoDate(weekParam)
    ? weekParam
    : getWeekStartIso(weekStartDay, 0);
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
  const dayLabels = getOrderedDayNamesForWeekStartDate(plan.weekStartDate);

  return NextResponse.json({
    plan,
    weekStartDay,
    dayLabels,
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
