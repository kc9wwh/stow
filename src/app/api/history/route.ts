import { asc, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  groceryTripItems,
  groceryTrips,
  mealPlanEntries,
  mealPlans,
  recipes,
  stores,
} from "@/db/schema";
import { getRecipeSummaryMetrics } from "@/lib/recipes/helpers";
import { calculatePlanPricingFromDb } from "@/lib/shopping/sync";
import { getActiveStore } from "@/lib/stores/active";

export async function GET() {
  const db = getDb();
  const store = getActiveStore(db);

  // 1. Past & active meal plans
  const allPlans = db
    .select()
    .from(mealPlans)
    .orderBy(desc(mealPlans.weekStartDate))
    .all();

  const plans = allPlans.map((plan) => {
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
    return {
      ...plan,
      estimatedCheckoutCents: pricing.estimatedCheckoutCents,
      entries: entries.map(({ entry, recipe }) => ({
        id: entry.id,
        recipeId: recipe.id,
        recipeTitle: recipe.title,
        dayOfWeek: entry.dayOfWeek,
        mealSlot: entry.mealSlot,
        cookedAt: entry.cookedAt,
      })),
    };
  });

  // 2. Spend & trip history
  const tripRows = db
    .select({
      trip: groceryTrips,
      store: stores,
    })
    .from(groceryTrips)
    .innerJoin(stores, eq(groceryTrips.storeId, stores.id))
    .orderBy(asc(groceryTrips.tripDate), asc(groceryTrips.createdAt))
    .all();

  const trips = tripRows.map(({ trip, store: s }) => {
    const items = db
      .select()
      .from(groceryTripItems)
      .where(eq(groceryTripItems.tripId, trip.id))
      .all();
    return {
      ...trip,
      storeName: s.name,
      storeLocation: s.location,
      items,
    };
  });

  // 3. Recipe insights (household rating, cook count, last cooked date, lowest checkout cost)
  const allRecipes = db.select().from(recipes).all();
  const allEntries = db.select().from(mealPlanEntries).all();

  const recipeInsights = allRecipes.map((r) => {
    const metrics = getRecipeSummaryMetrics(db, r.id, r.servings, r.title, store.id);
    const matchingEntries = allEntries.filter((e) => e.recipeId === r.id);
    const cookedEntries = matchingEntries
      .filter((e) => e.cookedAt !== null)
      .sort((a, b) => (b.cookedAt ?? "").localeCompare(a.cookedAt ?? ""));

    return {
      id: r.id,
      title: r.title,
      servings: r.servings,
      averageStars: metrics.ratings.averageStars,
      ratingCount: metrics.ratings.ratingCount,
      wouldMakeAgainPct: metrics.ratings.wouldMakeAgainPct,
      ratingsBreakdown: metrics.ratings.breakdown,
      cookCount: cookedEntries.length > 0 ? cookedEntries.length : matchingEntries.length,
      lastCookedAt: cookedEntries[0]?.cookedAt ?? null,
      estimatedCheckoutCents: metrics.pricing.estimatedCheckoutCents,
      perServingAmortizedCents: metrics.pricing.perServingAmortizedCents,
      unpricedCount: metrics.pricing.unpricedCount,
    };
  });

  return NextResponse.json({
    plans,
    trips: [...trips].reverse(),
    chartTrips: trips,
    recipeInsights,
  });
}
