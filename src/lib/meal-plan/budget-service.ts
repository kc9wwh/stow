import crypto from "node:crypto";
import { asc, eq, inArray } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import {
  aisles,
  canonicalIngredients,
  mealPlanEntries,
  mealPlans,
  pantryItems,
  recipeIngredients,
  recipeRatings,
  recipes,
  storeItems,
} from "@/db/schema";
import { calculateMealPlanPricing } from "@/lib/pricing/engine";
import type {
  MealPlanPricingResult,
  PricingCanonicalIngredient,
  PricingMealInput,
  PricingPantryItem,
  PricingStoreItem,
} from "@/lib/pricing/types";
import {
  type BudgetBasis,
  type BudgetPlanGenerationResult,
  type BudgetPlanMode,
  type BudgetPlannerExistingMeal,
  type BudgetPlannerRecipeCandidate,
  type MealSlot,
  generateBudgetMealPlan,
  getBudgetMetricCents,
} from "./budget-planner";

export interface BudgetPlanRequestOptions {
  targetBudgetCents: number;
  budgetBasis?: BudgetBasis;
  mealCount?: number;
  servingsPerMeal?: number | null;
  mode?: BudgetPlanMode;
  pantryFirst?: boolean;
  preferTopRated?: boolean;
}

export interface BudgetSelectionItemInput {
  recipeId: string;
  dayOfWeek: number;
  mealSlot: MealSlot;
  servingsOverride: number | null;
}

export interface BudgetSelectionPreviewResult {
  projectedPricing: MealPlanPricingResult;
  suggestionsOnlyPricing: MealPlanPricingResult;
  standaloneSumCheckoutCents: number;
  standaloneSumAmortizedCents: number;
  pooledSavingsCents: number;
  remainingBudgetCents: number;
}

export function loadPricingCatalogFromDb(
  db: BetterSQLite3Database<typeof schema>,
  storeId: string
): {
  canonicalIngredients: PricingCanonicalIngredient[];
  storeItems: PricingStoreItem[];
  pantryItems: PricingPantryItem[];
} {
  const allCanonical = db.select().from(canonicalIngredients).all();
  const storeAisles = db
    .select()
    .from(aisles)
    .where(eq(aisles.storeId, storeId))
    .all();
  const aisleMap = new Map(storeAisles.map((a) => [a.id, a]));
  const items = db
    .select()
    .from(storeItems)
    .where(eq(storeItems.storeId, storeId))
    .all();
  const pantry = db.select().from(pantryItems).all();

  return {
    canonicalIngredients: allCanonical.map((c) => ({
      id: c.id,
      canonicalName: c.canonicalName,
      displayName: c.displayName,
      category: c.category,
      gramsPerCup: c.gramsPerCup,
      gramsPerEach: c.gramsPerEach,
      aliases: (() => {
        try {
          return JSON.parse(c.aliasesJson);
        } catch {
          return [];
        }
      })(),
    })),
    storeItems: items.map((s) => {
      const a = aisleMap.get(s.aisleId);
      return {
        id: s.id,
        aisleId: s.aisleId,
        aisleName: a?.name,
        aisleNumber: a?.aisleNumber,
        aisleSortOrder: a?.sortOrder,
        canonicalIngredientId: s.canonicalIngredientId,
        productName: s.productName,
        packageLabel: s.packageLabel,
        packageQty: s.packageQty,
        packageUnit: s.packageUnit,
        priceCents: s.priceCents,
        isPreferred: s.isPreferred === 1,
      };
    }),
    pantryItems: pantry.map((p) => ({
      canonicalIngredientId: p.canonicalIngredientId,
      status: p.status,
    })),
  };
}

function loadExistingPlanMeals(
  db: BetterSQLite3Database<typeof schema>,
  mealPlanId: string
): BudgetPlannerExistingMeal[] {
  const rows = db
    .select({
      entry: mealPlanEntries,
      recipe: recipes,
    })
    .from(mealPlanEntries)
    .innerJoin(recipes, eq(mealPlanEntries.recipeId, recipes.id))
    .where(eq(mealPlanEntries.mealPlanId, mealPlanId))
    .orderBy(asc(mealPlanEntries.dayOfWeek), asc(mealPlanEntries.sortOrder))
    .all();

  return rows.map(({ entry, recipe }) => {
    const ings = db
      .select()
      .from(recipeIngredients)
      .where(eq(recipeIngredients.recipeId, recipe.id))
      .orderBy(asc(recipeIngredients.sortOrder))
      .all();

    return {
      recipeId: recipe.id,
      dayOfWeek: entry.dayOfWeek,
      mealInput: {
        recipeId: recipe.id,
        recipeTitle: recipe.title,
        baseServings: recipe.servings,
        servingsOverride: entry.servingsOverride,
        ingredients: ings.map((i) => ({
          canonicalIngredientId: i.canonicalIngredientId,
          canonicalNameFallback: i.canonicalNameFallback,
          rawText: i.rawText,
          quantity: i.quantity,
          unit: i.unit,
          isOptional: i.isOptional === 1,
        })),
      },
    };
  });
}

function loadCandidateRecipes(
  db: BetterSQLite3Database<typeof schema>
): BudgetPlannerRecipeCandidate[] {
  const allRecipes = db.select().from(recipes).all();
  const allIngredients = db
    .select()
    .from(recipeIngredients)
    .orderBy(asc(recipeIngredients.sortOrder))
    .all();
  const allRatings = db.select().from(recipeRatings).all();

  const ingsByRecipe = new Map<string, typeof allIngredients>();
  for (const ing of allIngredients) {
    const list = ingsByRecipe.get(ing.recipeId) ?? [];
    list.push(ing);
    ingsByRecipe.set(ing.recipeId, list);
  }

  const ratingsByRecipe = new Map<string, typeof allRatings>();
  for (const r of allRatings) {
    const list = ratingsByRecipe.get(r.recipeId) ?? [];
    list.push(r);
    ratingsByRecipe.set(r.recipeId, list);
  }

  return allRecipes.map((r) => {
    const rIngs = ingsByRecipe.get(r.id) ?? [];
    const rRatings = ratingsByRecipe.get(r.id) ?? [];
    const ratingCount = rRatings.length;
    const averageStars =
      ratingCount > 0
        ? Number(
            (
              rRatings.reduce((sum, item) => sum + item.stars, 0) / ratingCount
            ).toFixed(1)
          )
        : null;
    const wouldMakeAgainPct =
      ratingCount > 0
        ? Math.round(
            (rRatings.filter((item) => item.wouldMakeAgain === 1).length /
              ratingCount) *
              100
          )
        : null;

    let tags: string[] = [];
    try {
      const parsed = JSON.parse(r.tagsJson);
      if (Array.isArray(parsed)) {
        tags = parsed.filter((x): x is string => typeof x === "string");
      }
    } catch {
      tags = [];
    }

    return {
      id: r.id,
      title: r.title,
      baseServings: r.servings,
      tags,
      averageStars,
      ratingCount,
      wouldMakeAgainPct,
      ingredients: rIngs.map((i) => ({
        canonicalIngredientId: i.canonicalIngredientId,
        canonicalNameFallback: i.canonicalNameFallback,
        rawText: i.rawText,
        quantity: i.quantity,
        unit: i.unit,
        isOptional: i.isOptional === 1,
      })),
    };
  });
}

export function generateBudgetPlanFromDb(
  db: BetterSQLite3Database<typeof schema>,
  mealPlanId: string,
  storeId: string,
  options: BudgetPlanRequestOptions
): BudgetPlanGenerationResult {
  const catalog = loadPricingCatalogFromDb(db, storeId);
  const candidates = loadCandidateRecipes(db);
  const existingMeals = loadExistingPlanMeals(db, mealPlanId);

  return generateBudgetMealPlan({
    candidates,
    existingMeals,
    canonicalIngredients: catalog.canonicalIngredients,
    storeItems: catalog.storeItems,
    pantryItems: catalog.pantryItems,
    targetBudgetCents: options.targetBudgetCents,
    budgetBasis: options.budgetBasis,
    mealCount: options.mealCount,
    servingsPerMeal: options.servingsPerMeal,
    mode: options.mode,
    pantryFirst: options.pantryFirst,
    preferTopRated: options.preferTopRated,
  });
}

export function previewBudgetSelectionFromDb(
  db: BetterSQLite3Database<typeof schema>,
  mealPlanId: string,
  storeId: string,
  items: BudgetSelectionItemInput[],
  options: {
    targetBudgetCents: number;
    budgetBasis: BudgetBasis;
    mode: BudgetPlanMode;
  }
): BudgetSelectionPreviewResult {
  const catalog = loadPricingCatalogFromDb(db, storeId);
  const existingMeals =
    options.mode === "add" ? loadExistingPlanMeals(db, mealPlanId) : [];
  const existingInputs = existingMeals.map((m) => m.mealInput);

  const selectedInputs: PricingMealInput[] = [];
  let standaloneSumCheckoutCents = 0;
  let standaloneSumAmortizedCents = 0;

  for (const item of items) {
    const recipe = db
      .select()
      .from(recipes)
      .where(eq(recipes.id, item.recipeId))
      .get();
    if (!recipe) continue;

    const ings = db
      .select()
      .from(recipeIngredients)
      .where(eq(recipeIngredients.recipeId, recipe.id))
      .orderBy(asc(recipeIngredients.sortOrder))
      .all();

    const mealInput: PricingMealInput = {
      recipeId: recipe.id,
      recipeTitle: recipe.title,
      baseServings: recipe.servings,
      servingsOverride:
        item.servingsOverride && item.servingsOverride !== recipe.servings
          ? item.servingsOverride
          : null,
      ingredients: ings.map((i) => ({
        canonicalIngredientId: i.canonicalIngredientId,
        canonicalNameFallback: i.canonicalNameFallback,
        rawText: i.rawText,
        quantity: i.quantity,
        unit: i.unit,
        isOptional: i.isOptional === 1,
      })),
    };
    selectedInputs.push(mealInput);

    const standalone = calculateMealPlanPricing({
      meals: [mealInput],
      canonicalIngredients: catalog.canonicalIngredients,
      storeItems: catalog.storeItems,
      pantryItems: catalog.pantryItems,
    });
    standaloneSumCheckoutCents += standalone.estimatedCheckoutCents;
    standaloneSumAmortizedCents += standalone.amortizedTotalCents;
  }

  const basePricing = calculateMealPlanPricing({
    meals: existingInputs,
    canonicalIngredients: catalog.canonicalIngredients,
    storeItems: catalog.storeItems,
    pantryItems: catalog.pantryItems,
  });

  const projectedPricing = calculateMealPlanPricing({
    meals: [...existingInputs, ...selectedInputs],
    canonicalIngredients: catalog.canonicalIngredients,
    storeItems: catalog.storeItems,
    pantryItems: catalog.pantryItems,
  });

  const suggestionsOnlyPricing = calculateMealPlanPricing({
    meals: selectedInputs,
    canonicalIngredients: catalog.canonicalIngredients,
    storeItems: catalog.storeItems,
    pantryItems: catalog.pantryItems,
  });

  const baseMetric = getBudgetMetricCents(basePricing, options.budgetBasis);
  const projectedMetric = getBudgetMetricCents(projectedPricing, options.budgetBasis);
  const standaloneMetricSum =
    options.budgetBasis === "amortized"
      ? standaloneSumAmortizedCents
      : standaloneSumCheckoutCents;

  return {
    projectedPricing,
    suggestionsOnlyPricing,
    standaloneSumCheckoutCents,
    standaloneSumAmortizedCents,
    pooledSavingsCents: Math.max(
      0,
      standaloneMetricSum - Math.max(0, projectedMetric - baseMetric)
    ),
    remainingBudgetCents: options.targetBudgetCents - projectedMetric,
  };
}

export function applyBudgetPlanToDb(
  db: BetterSQLite3Database<typeof schema>,
  mealPlanId: string,
  params: {
    mode: BudgetPlanMode;
    targetBudgetCents: number | null;
    entries: BudgetSelectionItemInput[];
  }
): { appliedCount: number } {
  const now = new Date().toISOString();

  return db.transaction((tx) => {
    const plan = tx
      .select()
      .from(mealPlans)
      .where(eq(mealPlans.id, mealPlanId))
      .get();
    if (!plan) {
      throw new Error("Meal plan not found");
    }

    const recipeIds = Array.from(new Set(params.entries.map((e) => e.recipeId)));
    const foundRecipes =
      recipeIds.length > 0
        ? tx.select().from(recipes).where(inArray(recipes.id, recipeIds)).all()
        : [];
    const recipeMap = new Map(foundRecipes.map((r) => [r.id, r]));

    for (const entry of params.entries) {
      if (!recipeMap.has(entry.recipeId)) {
        throw new Error(`Recipe not found: ${entry.recipeId}`);
      }
    }

    if (params.mode === "replace") {
      tx.delete(mealPlanEntries)
        .where(eq(mealPlanEntries.mealPlanId, mealPlanId))
        .run();
    }

    const existingEntries = tx
      .select()
      .from(mealPlanEntries)
      .where(eq(mealPlanEntries.mealPlanId, mealPlanId))
      .all();

    const maxSortByDay = new Map<number, number>();
    for (const ex of existingEntries) {
      const prev = maxSortByDay.get(ex.dayOfWeek) ?? -1;
      if (ex.sortOrder > prev) maxSortByDay.set(ex.dayOfWeek, ex.sortOrder);
    }

    for (const item of params.entries) {
      const recipe = recipeMap.get(item.recipeId)!;
      const clampedDay = Math.max(0, Math.min(6, Math.round(item.dayOfWeek)));
      const nextSort = (maxSortByDay.get(clampedDay) ?? -1) + 1;
      maxSortByDay.set(clampedDay, nextSort);

      const servingsOverride =
        item.servingsOverride &&
        item.servingsOverride > 0 &&
        item.servingsOverride !== recipe.servings
          ? item.servingsOverride
          : null;

      tx.insert(mealPlanEntries)
        .values({
          id: crypto.randomUUID(),
          mealPlanId,
          recipeId: item.recipeId,
          dayOfWeek: clampedDay,
          mealSlot: item.mealSlot,
          servingsOverride,
          cookedAt: null,
          sortOrder: nextSort,
        })
        .run();
    }

    tx.update(mealPlans)
      .set({
        targetBudgetCents: params.targetBudgetCents,
        updatedAt: now,
      })
      .where(eq(mealPlans.id, mealPlanId))
      .run();

    return { appliedCount: params.entries.length };
  });
}
