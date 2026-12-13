import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { describe, expect, it } from "vitest";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { seedDatabaseIfEmpty } from "@/db/seed";
import {
  assignDayIndices,
  generateBudgetMealPlan,
  type BudgetPlannerRecipeCandidate,
} from "@/lib/meal-plan/budget-planner";
import {
  applyBudgetPlanToDb,
  generateBudgetPlanFromDb,
  previewBudgetSelectionFromDb,
} from "@/lib/meal-plan/budget-service";
import type {
  PricingCanonicalIngredient,
  PricingPantryItem,
  PricingStoreItem,
} from "@/lib/pricing/types";

const CANONICALS: PricingCanonicalIngredient[] = [
  {
    id: "c-pasta",
    canonicalName: "rigatoni",
    displayName: "Rigatoni",
    category: "Pantry",
  },
  {
    id: "c-tomatoes",
    canonicalName: "crushed tomatoes",
    displayName: "Crushed Tomatoes",
    category: "Pantry",
  },
  {
    id: "c-cream",
    canonicalName: "heavy cream",
    displayName: "Heavy Cream",
    category: "Dairy",
    gramsPerCup: 238,
  },
  {
    id: "c-chicken",
    canonicalName: "chicken breast",
    displayName: "Chicken Breast",
    category: "Meat",
  },
  {
    id: "c-steak",
    canonicalName: "flank steak",
    displayName: "Flank Steak",
    category: "Meat",
  },
  {
    id: "c-garlic",
    canonicalName: "garlic",
    displayName: "Garlic",
    category: "Produce",
  },
];

const STORE_ITEMS: PricingStoreItem[] = [
  {
    id: "si-pasta",
    aisleId: "a-pantry",
    canonicalIngredientId: "c-pasta",
    productName: "Rigatoni",
    packageLabel: "16 oz box",
    packageQty: 16,
    packageUnit: "oz",
    priceCents: 189,
    isPreferred: true,
  },
  {
    id: "si-tomatoes",
    aisleId: "a-pantry",
    canonicalIngredientId: "c-tomatoes",
    productName: "Crushed Tomatoes",
    packageLabel: "28 oz can",
    packageQty: 28,
    packageUnit: "oz",
    priceCents: 179,
    isPreferred: true,
  },
  {
    id: "si-cream",
    aisleId: "a-dairy",
    canonicalIngredientId: "c-cream",
    productName: "Heavy Cream",
    packageLabel: "1 pint carton",
    packageQty: 1,
    packageUnit: "pint",
    priceCents: 349,
    isPreferred: true,
  },
  {
    id: "si-chicken",
    aisleId: "a-meat",
    canonicalIngredientId: "c-chicken",
    productName: "Chicken Breast",
    packageLabel: "1.5 lb pack",
    packageQty: 1.5,
    packageUnit: "lb",
    priceCents: 499,
    isPreferred: true,
  },
  {
    id: "si-steak",
    aisleId: "a-meat",
    canonicalIngredientId: "c-steak",
    productName: "Flank Steak",
    packageLabel: "1.5 lb pack",
    packageQty: 1.5,
    packageUnit: "lb",
    priceCents: 1399,
    isPreferred: true,
  },
  {
    id: "si-garlic",
    aisleId: "a-produce",
    canonicalIngredientId: "c-garlic",
    productName: "Garlic",
    packageLabel: "1 bulb",
    packageQty: 10,
    packageUnit: "clove",
    priceCents: 99,
    isPreferred: true,
  },
];

const SAMPLE_CANDIDATES: BudgetPlannerRecipeCandidate[] = [
  {
    id: "r-pasta",
    title: "Creamy Tomato Rigatoni",
    baseServings: 4,
    tags: ["pasta", "dinner"],
    averageStars: 4.8,
    ratingCount: 2,
    wouldMakeAgainPct: 100,
    ingredients: [
      {
        canonicalIngredientId: "c-pasta",
        canonicalNameFallback: "rigatoni",
        rawText: "16 oz rigatoni",
        quantity: 16,
        unit: "oz",
      },
      {
        canonicalIngredientId: "c-tomatoes",
        canonicalNameFallback: "crushed tomatoes",
        rawText: "28 oz crushed tomatoes",
        quantity: 28,
        unit: "oz",
      },
      {
        canonicalIngredientId: "c-cream",
        canonicalNameFallback: "heavy cream",
        rawText: "1 cup heavy cream",
        quantity: 1,
        unit: "cup",
      },
      {
        canonicalIngredientId: "c-garlic",
        canonicalNameFallback: "garlic",
        rawText: "3 cloves garlic",
        quantity: 3,
        unit: "clove",
      },
    ],
  },
  {
    id: "r-chicken",
    title: "Garlic Cream Chicken",
    baseServings: 4,
    tags: ["skillet", "dinner"],
    averageStars: 4.5,
    ratingCount: 2,
    wouldMakeAgainPct: 100,
    ingredients: [
      {
        canonicalIngredientId: "c-chicken",
        canonicalNameFallback: "chicken breast",
        rawText: "1.5 lb chicken breast",
        quantity: 1.5,
        unit: "lb",
      },
      {
        canonicalIngredientId: "c-cream",
        canonicalNameFallback: "heavy cream",
        rawText: "1 cup heavy cream",
        quantity: 1,
        unit: "cup",
      },
      {
        canonicalIngredientId: "c-garlic",
        canonicalNameFallback: "garlic",
        rawText: "4 cloves garlic",
        quantity: 4,
        unit: "clove",
      },
    ],
  },
  {
    id: "r-steak",
    title: "Garlic Flank Steak",
    baseServings: 4,
    tags: ["dinner"],
    averageStars: 5,
    ratingCount: 1,
    wouldMakeAgainPct: 100,
    ingredients: [
      {
        canonicalIngredientId: "c-steak",
        canonicalNameFallback: "flank steak",
        rawText: "1.5 lb flank steak",
        quantity: 1.5,
        unit: "lb",
      },
      {
        canonicalIngredientId: "c-garlic",
        canonicalNameFallback: "garlic",
        rawText: "4 cloves garlic",
        quantity: 4,
        unit: "clove",
      },
    ],
  },
];

function createSeededMemoryDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });
  seedDatabaseIfEmpty(db);
  return { sqlite, db };
}

describe("Budget Meal Planner Engine (Pure Unit Tests)", () => {
  it("picks pooled meals within target checkout budget and computes pooling savings", () => {
    // Pasta ($8.16 solo) + Chicken ($9.47 solo) pool heavy cream ($3.49) & garlic ($0.99)
    // Pooled checkout = 189 + 179 + 349 + 499 + 99 = 1315 cents ($13.15)
    const res = generateBudgetMealPlan({
      candidates: SAMPLE_CANDIDATES,
      canonicalIngredients: CANONICALS,
      storeItems: STORE_ITEMS,
      pantryItems: [],
      targetBudgetCents: 1400,
      budgetBasis: "checkout",
      mealCount: 2,
      mode: "replace",
    });

    expect(res.status).toBe("within_budget");
    expect(res.suggestions).toHaveLength(2);
    expect(res.suggestions.map((s) => s.recipeId).sort()).toEqual([
      "r-chicken",
      "r-pasta",
    ]);
    expect(res.projectedPricing.estimatedCheckoutCents).toBe(1315);
    expect(res.remainingBudgetCents).toBe(85);
    expect(res.pooledSavingsCents).toBe(448); // $3.49 cream + $0.99 garlic saved
  });

  it("discounts stocked pantry ingredients and respects servings scaling", () => {
    const pantry: PricingPantryItem[] = [
      { canonicalIngredientId: "c-cream", status: "in_stock" },
      { canonicalIngredientId: "c-garlic", status: "in_stock" },
    ];

    const res = generateBudgetMealPlan({
      candidates: SAMPLE_CANDIDATES,
      canonicalIngredients: CANONICALS,
      storeItems: STORE_ITEMS,
      pantryItems: pantry,
      targetBudgetCents: 1000,
      budgetBasis: "checkout",
      mealCount: 2,
      servingsPerMeal: 2,
      mode: "replace",
    });

    expect(res.status).toBe("within_budget");
    // Pasta (189 + 179) + Chicken (499) = 867 cents, both scaled to 2 servings
    expect(res.projectedPricing.estimatedCheckoutCents).toBe(867);
    expect(res.suggestions.every((s) => s.servingsOverride === 2)).toBe(true);
    expect(res.suggestions.every((s) => s.pantryCoveredCount >= 2)).toBe(true);
  });

  it("returns partial_within_budget when fewer than requested meals fit under budget", () => {
    // Cheapest 1 meal is Pasta (816 cents); cheapest 2 meals is 1315 cents
    const res = generateBudgetMealPlan({
      candidates: SAMPLE_CANDIDATES,
      canonicalIngredients: CANONICALS,
      storeItems: STORE_ITEMS,
      pantryItems: [],
      targetBudgetCents: 1000,
      budgetBasis: "checkout",
      mealCount: 2,
      mode: "replace",
    });

    expect(res.status).toBe("partial_within_budget");
    expect(res.suggestions).toHaveLength(1);
    expect(res.projectedPricing.estimatedCheckoutCents).toBeLessThanOrEqual(1000);
    expect(res.closestFullPlanCostCents).toBe(1315);
  });

  it("supports amortized budget basis and add mode on open weekdays", () => {
    const res = generateBudgetMealPlan({
      candidates: SAMPLE_CANDIDATES,
      existingMeals: [
        {
          recipeId: "r-pasta",
          dayOfWeek: 0,
          mealInput: {
            recipeId: "r-pasta",
            recipeTitle: "Creamy Tomato Rigatoni",
            baseServings: 4,
            ingredients: SAMPLE_CANDIDATES[0].ingredients,
          },
        },
      ],
      canonicalIngredients: CANONICALS,
      storeItems: STORE_ITEMS,
      pantryItems: [],
      targetBudgetCents: 1600,
      budgetBasis: "amortized",
      mealCount: 1,
      mode: "add",
    });

    expect(res.status).toBe("within_budget");
    expect(res.suggestions).toHaveLength(1);
    expect(res.suggestions[0].recipeId).toBe("r-chicken");
    expect(res.suggestions[0].dayOfWeek).toBe(1); // skips occupied day 0
  });

  it("handles empty recipe catalog cleanly and distributes days evenly", () => {
    const empty = generateBudgetMealPlan({
      candidates: [],
      canonicalIngredients: CANONICALS,
      storeItems: STORE_ITEMS,
      pantryItems: [],
      targetBudgetCents: 2500,
    });
    expect(empty.status).toBe("no_recipes");
    expect(empty.suggestions).toHaveLength(0);

    expect(assignDayIndices(4, [0, 2])).toEqual([1, 3, 4, 5]);
  });
});

describe("Budget Meal Planner SQLite Integration & Migration", () => {
  it("generates, recalculates, and transactionally applies budget meals on seeded Woodman's DB", () => {
    const { db } = createSeededMemoryDb();
    const store = db
      .select()
      .from(schema.stores)
      .where(eq(schema.stores.isPrimary, 1))
      .get()!;
    const activePlan = db
      .select()
      .from(schema.mealPlans)
      .where(eq(schema.mealPlans.status, "active"))
      .get()!;

    const generated = generateBudgetPlanFromDb(db, activePlan.id, store.id, {
      targetBudgetCents: 3000,
      budgetBasis: "checkout",
      mealCount: 2,
      servingsPerMeal: 2,
      mode: "replace",
      pantryFirst: true,
      preferTopRated: true,
    });

    expect(generated.status).toBe("within_budget");
    expect(generated.suggestions).toHaveLength(2);
    expect(generated.projectedPricing.estimatedCheckoutCents).toBeLessThanOrEqual(
      3000
    );

    // Recalculate when toggling down to 1 meal
    const first = generated.suggestions[0];
    const recalc = previewBudgetSelectionFromDb(
      db,
      activePlan.id,
      store.id,
      [
        {
          recipeId: first.recipeId,
          dayOfWeek: first.dayOfWeek,
          mealSlot: first.mealSlot,
          servingsOverride: 2,
        },
      ],
      {
        targetBudgetCents: 3000,
        budgetBasis: "checkout",
        mode: "replace",
      }
    );
    expect(recalc.projectedPricing.estimatedCheckoutCents).toBeLessThanOrEqual(
      generated.projectedPricing.estimatedCheckoutCents
    );

    // Apply generated suggestions and verify meal_plans.targetBudgetCents + entries
    const applied = applyBudgetPlanToDb(db, activePlan.id, {
      mode: "replace",
      targetBudgetCents: 3000,
      entries: generated.suggestions.map((s) => ({
        recipeId: s.recipeId,
        dayOfWeek: s.dayOfWeek,
        mealSlot: s.mealSlot,
        servingsOverride: s.servingsOverride,
      })),
    });
    expect(applied.appliedCount).toBe(2);

    const updatedPlan = db
      .select()
      .from(schema.mealPlans)
      .where(eq(schema.mealPlans.id, activePlan.id))
      .get()!;
    expect(updatedPlan.targetBudgetCents).toBe(3000);

    const entries = db
      .select()
      .from(schema.mealPlanEntries)
      .where(eq(schema.mealPlanEntries.mealPlanId, activePlan.id))
      .all();
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.dayOfWeek >= 0 && e.dayOfWeek <= 6)).toBe(true);
  });

  it("upgrades a legacy meal_plans table missing target_budget_cents without data loss", () => {
    const sqlite = new Database(":memory:");
    sqlite.pragma("foreign_keys = ON");
    sqlite.exec(`
      CREATE TABLE meal_plans (
        id TEXT PRIMARY KEY NOT NULL,
        week_start_date TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO meal_plans (id, week_start_date, title, status, created_at, updated_at)
      VALUES ('plan-legacy', '2026-12-07', 'Week of 2026-12-07', 'active', '2026-12-07T00:00:00Z', '2026-12-07T00:00:00Z');
    `);

    runMigrations(sqlite);

    const cols = sqlite
      .prepare("PRAGMA table_info(meal_plans)")
      .all() as Array<{ name: string }>;
    expect(cols.some((c) => c.name === "target_budget_cents")).toBe(true);

    const db = drizzle(sqlite, { schema });
    const legacyRow = db
      .select()
      .from(schema.mealPlans)
      .where(eq(schema.mealPlans.id, "plan-legacy"))
      .get();
    expect(legacyRow?.title).toBe("Week of 2026-12-07");
    expect(legacyRow?.targetBudgetCents).toBeNull();
  });
});
