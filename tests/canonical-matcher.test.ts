import crypto from "node:crypto";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { describe, expect, it } from "vitest";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { seedDatabaseIfEmpty } from "@/db/seed";
import { upsertBulkPantryItems } from "@/lib/pantry/bulk";
import { calculateMealPlanPricing } from "@/lib/pricing/engine";
import {
  isFreeIngredient,
  matchCanonicalIngredient,
  matchPantryCanonicalByName,
  type CanonicalMatchCandidate,
} from "@/lib/recipes/canonical-matcher";
import { parseIngredientLine } from "@/lib/recipes/ingredient-parser";
import { syncShoppingListFromPlan } from "@/lib/shopping/sync";
import { getActiveStore } from "@/lib/stores/active";
import { reconcileRecipesAndPantryWithCatalog } from "@/lib/stores/importer";
import type { PricingCanonicalIngredient, PricingStoreItem } from "@/lib/pricing/types";

const CANDIDATES: CanonicalMatchCandidate[] = [
  {
    id: "c-salt-shadow",
    canonicalName: "salt",
    displayName: "Salt",
    aliases: ["salt"],
    hasStoreItem: false,
  },
  {
    id: "c-kosher-salt",
    canonicalName: "kosher salt",
    displayName: "Kosher Salt",
    aliases: ["salt", "sea salt", "table salt"],
    hasStoreItem: true,
  },
  {
    id: "c-butter",
    canonicalName: "unsalted butter",
    displayName: "Unsalted Butter",
    aliases: ["butter", "salted butter", "ghee", "margarine"],
    hasStoreItem: true,
  },
  {
    id: "c-peanut-butter",
    canonicalName: "peanut butter",
    displayName: "Peanut Butter",
    aliases: [],
    hasStoreItem: true,
  },
  {
    id: "c-cream",
    canonicalName: "heavy cream",
    displayName: "Heavy Whipping Cream",
    aliases: ["heavy whipping cream", "whipping cream", "thickened cream"],
    hasStoreItem: true,
  },
  {
    id: "c-cilantro",
    canonicalName: "cilantro",
    displayName: "Fresh Cilantro",
    aliases: ["fresh cilantro", "coriander leaves", "coriander"],
    hasStoreItem: true,
  },
  {
    id: "c-yogurt",
    canonicalName: "greek yogurt",
    displayName: "Plain Greek Yogurt",
    aliases: ["plain yogurt", "yogurt"],
    hasStoreItem: true,
  },
  {
    id: "c-beef",
    canonicalName: "ground beef",
    displayName: "Ground Beef (85/15)",
    aliases: ["lean ground beef", "beef", "hamburger"],
    hasStoreItem: true,
  },
  {
    id: "c-cayenne",
    canonicalName: "cayenne pepper",
    displayName: "Cayenne Pepper",
    aliases: ["cayenne", "cayenne pepper powder"],
    hasStoreItem: true,
  },
];

describe("Smart Ingredient Parser & Canonical Matcher", () => {
  it("parses leading decimals (.5), slash prefixes, and 'pinch of' phrases", () => {
    const halfLb = parseIngredientLine(".5 lb hamburger");
    expect(halfLb.quantity).toBeCloseTo(0.5);
    expect(halfLb.unit).toBe("lb");
    expect(halfLb.canonicalName).toBe("hamburger");

    const slashMetric = parseIngredientLine("/ 750 g chicken thigh fillets");
    expect(slashMetric.canonicalName).toBe("chicken thigh fillets");

    const pinchSalt = parseIngredientLine("pinch of salt");
    expect(pinchSalt.canonicalName).toBe("salt");
  });

  it("matches 'or' and '/' alternatives, UK spellings, and prefers priced catalog items over shadow rows", () => {
    expect(matchCanonicalIngredient("salt", CANDIDATES)?.id).toBe("c-kosher-salt");
    expect(matchCanonicalIngredient("pinch of salt", CANDIDATES)?.id).toBe("c-kosher-salt");
    expect(matchCanonicalIngredient("butter or margarine", CANDIDATES)?.id).toBe("c-butter");
    expect(matchCanonicalIngredient("ghee or butter", CANDIDATES)?.id).toBe("c-butter");
    expect(matchCanonicalIngredient("heavy / thickened cream", CANDIDATES)?.id).toBe("c-cream");
    expect(matchCanonicalIngredient("coriander/cilantro", CANDIDATES)?.id).toBe("c-cilantro");
    expect(matchCanonicalIngredient("plain yoghurt", CANDIDATES)?.id).toBe("c-yogurt");
    expect(
      matchCanonicalIngredient("chilli powder or cayenne pepper powder", CANDIDATES)?.id
    ).toBe("c-cayenne");
    expect(matchCanonicalIngredient("hamburger", CANDIDATES)?.id).toBe("c-beef");
  });

  it("treats tap water as free and bypasses unpriced shadow rows during pricing", () => {
    expect(isFreeIngredient("water")).toBe(true);
    expect(isFreeIngredient("cold water")).toBe(true);
    expect(isFreeIngredient("heavy cream")).toBe(false);

    const canonicals: PricingCanonicalIngredient[] = [
      {
        id: "c-salt-shadow",
        canonicalName: "salt",
        displayName: "Salt",
        category: "Pantry",
        aliases: ["salt"],
      },
      {
        id: "c-kosher-salt",
        canonicalName: "kosher salt",
        displayName: "Kosher Salt",
        category: "Spices",
        gramsPerCup: 240,
        aliases: ["salt"],
      },
    ];

    const storeItems: PricingStoreItem[] = [
      {
        id: "si-salt",
        aisleId: "a-spices",
        aisleName: "Spices",
        aisleSortOrder: 50,
        canonicalIngredientId: "c-kosher-salt",
        productName: "Morton Kosher Salt",
        packageLabel: "48 oz box",
        packageQty: 48,
        packageUnit: "oz",
        priceCents: 329,
        isPreferred: true,
      },
    ];

    const res = calculateMealPlanPricing({
      meals: [
        {
          recipeId: "r1",
          recipeTitle: "Test",
          baseServings: 4,
          ingredients: [
            {
              canonicalIngredientId: "c-salt-shadow",
              canonicalNameFallback: "salt",
              rawText: "1 tsp salt",
              quantity: 1,
              unit: "tsp",
            },
            {
              canonicalIngredientId: null,
              canonicalNameFallback: "water",
              rawText: "1 cup water",
              quantity: 1,
              unit: "cup",
            },
          ],
        },
      ],
      canonicalIngredients: canonicals,
      storeItems,
      pantryItems: [],
    });

    expect(res.unpricedCount).toBe(0);
    expect(res.estimatedCheckoutCents).toBe(329);
  });

  it("matches stocked pantry names with high precision while preventing false positives", () => {
    const pantryCandidates: CanonicalMatchCandidate[] = [
      {
        id: "p-hot-sauce",
        canonicalName: "hot sauce",
        displayName: "Hot Sauce",
        aliases: ["hot sauce"],
      },
      {
        id: "p-red-pepper-flakes",
        canonicalName: "red pepper flakes",
        displayName: "Red Pepper Flakes",
        aliases: ["crushed red pepper"],
      },
      {
        id: "p-yogurt",
        canonicalName: "yogurt",
        displayName: "Yogurt",
        aliases: ["plain yogurt"],
      },
      {
        id: "p-jalapeno",
        canonicalName: "jalapeno",
        displayName: "Jalapeno",
        aliases: [],
      },
      {
        id: "p-garlic-powder",
        canonicalName: "garlic powder",
        displayName: "Garlic Powder",
        aliases: [],
      },
      {
        id: "p-unsalted-butter",
        canonicalName: "unsalted butter",
        displayName: "Unsalted Butter",
        aliases: ["butter"],
      },
      {
        id: "p-chicken-broth",
        canonicalName: "chicken broth",
        displayName: "Chicken Broth",
        aliases: [],
      },
    ];

    expect(matchPantryCanonicalByName(["hot sauce"], pantryCandidates)?.id).toBe("p-hot-sauce");
    expect(matchPantryCanonicalByName(["Hot Sauce, to taste"], pantryCandidates)?.id).toBe(
      "p-hot-sauce"
    );
    expect(matchPantryCanonicalByName(["dash of hot sauce"], pantryCandidates)?.id).toBe(
      "p-hot-sauce"
    );
    expect(matchPantryCanonicalByName(["red pepper flake"], pantryCandidates)?.id).toBe(
      "p-red-pepper-flakes"
    );
    expect(matchPantryCanonicalByName(["plain yoghurt"], pantryCandidates)?.id).toBe("p-yogurt");
    expect(matchPantryCanonicalByName(["jalapeño"], pantryCandidates)?.id).toBe("p-jalapeno");

    // Must not strip identity words or run token-subset matching
    expect(matchPantryCanonicalByName(["garlic"], pantryCandidates)).toBeNull();
    expect(
      matchPantryCanonicalByName(
        ["garlic powder"],
        [{ id: "p-garlic", canonicalName: "garlic", displayName: "Garlic", aliases: [] }]
      )
    ).toBeNull();
    expect(matchPantryCanonicalByName(["peanut butter"], pantryCandidates)).toBeNull();
    expect(
      matchPantryCanonicalByName(
        ["unsalted butter"],
        [
          {
            id: "p-peanut-butter",
            canonicalName: "peanut butter",
            displayName: "Peanut Butter",
            aliases: [],
          },
        ]
      )
    ).toBeNull();
    expect(matchPantryCanonicalByName(["chicken breast"], pantryCandidates)).toBeNull();
  });

  it("reconciles legacy shadow pantry & unlinked recipe rows idempotently and excludes stocked items on sync", () => {
    const sqlite = new Database(":memory:");
    sqlite.pragma("foreign_keys = ON");
    runMigrations(sqlite);
    const db = drizzle(sqlite, { schema });
    seedDatabaseIfEmpty(db);

    const store = getActiveStore(db);
    const now = new Date().toISOString();

    // Seed already creates in_stock kosher salt; downgrade kosher salt to out_of_stock first
    const kosherSalt = db
      .select()
      .from(schema.canonicalIngredients)
      .where(eq(schema.canonicalIngredients.canonicalName, "kosher salt"))
      .get()!;

    db.update(schema.pantryItems)
      .set({ status: "out_of_stock", updatedAt: now })
      .where(eq(schema.pantryItems.canonicalIngredientId, kosherSalt.id))
      .run();

    // Create a legacy unpriced shadow canonical row "salt" with running_low status
    const shadowSaltId = crypto.randomUUID();
    db.insert(schema.canonicalIngredients)
      .values({
        id: shadowSaltId,
        canonicalName: "salt",
        displayName: "Salt",
        category: "Spices",
        defaultUnit: "each",
        aliasesJson: JSON.stringify(["salt"]),
      })
      .run();
    db.insert(schema.pantryItems)
      .values({
        id: crypto.randomUUID(),
        canonicalIngredientId: shadowSaltId,
        status: "running_low",
        location: "spice_rack",
        updatedAt: now,
      })
      .run();

    // Create another shadow row "sauce hot" -> wait, test a non-catalog custom condiment stocked in pantry
    const customSauceId = crypto.randomUUID();
    db.insert(schema.canonicalIngredients)
      .values({
        id: customSauceId,
        canonicalName: "chili crisp",
        displayName: "Chili Crisp",
        category: "Condiments",
        defaultUnit: "each",
        aliasesJson: JSON.stringify(["chili crisp"]),
      })
      .run();
    db.insert(schema.pantryItems)
      .values({
        id: crypto.randomUUID(),
        canonicalIngredientId: customSauceId,
        status: "in_stock",
        location: "pantry",
        updatedAt: now,
      })
      .run();

    // Also add an unlinked recipe using "hot sauce" (in catalog) and "chili crisp" (shadow pantry only)
    const hotSauceCanonical = db
      .select()
      .from(schema.canonicalIngredients)
      .where(eq(schema.canonicalIngredients.canonicalName, "hot sauce"))
      .get()!;
    db.insert(schema.pantryItems)
      .values({
        id: crypto.randomUUID(),
        canonicalIngredientId: hotSauceCanonical.id,
        status: "in_stock",
        location: "pantry",
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();

    const recipeId = crypto.randomUUID();
    db.insert(schema.recipes)
      .values({
        id: recipeId,
        title: "Spicy Noodle Bowl",
        description: "Test",
        servings: 4,
        sourceType: "manual",
        instructionsJson: JSON.stringify(["Mix and serve."]),
        tagsJson: JSON.stringify([]),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(schema.recipeIngredients)
      .values([
        {
          id: crypto.randomUUID(),
          recipeId,
          canonicalIngredientId: null,
          rawText: "2 tbsp hot sauce",
          canonicalNameFallback: "hot sauce",
          quantity: 2,
          unit: "tbsp",
          isOptional: 0,
          sortOrder: 0,
        },
        {
          id: crypto.randomUUID(),
          recipeId,
          canonicalIngredientId: null,
          rawText: "1 tbsp chili crisp",
          canonicalNameFallback: "chili crisp",
          quantity: 1,
          unit: "tbsp",
          isOptional: 0,
          sortOrder: 1,
        },
      ])
      .run();

    // Add a meal plan entry for this recipe
    const activePlan = db
      .select()
      .from(schema.mealPlans)
      .where(eq(schema.mealPlans.status, "active"))
      .get()!;
    db.insert(schema.mealPlanEntries)
      .values({
        id: crypto.randomUUID(),
        mealPlanId: activePlan.id,
        recipeId,
        dayOfWeek: 4,
        mealSlot: "dinner",
        sortOrder: 0,
      })
      .run();

    // Run startup reconciliation (merges shadow salt -> kosher salt preserving running_low > out_of_stock,
    // and links unlinked hot sauce & chili crisp recipe ingredients)
    const firstPass = reconcileRecipesAndPantryWithCatalog(db, store.id);
    expect(firstPass.mergedPantryItems).toBe(1);
    expect(firstPass.updatedRecipeIngredients).toBeGreaterThanOrEqual(2);

    const mergedKosherSaltPantry = db
      .select()
      .from(schema.pantryItems)
      .where(eq(schema.pantryItems.canonicalIngredientId, kosherSalt.id))
      .get();
    expect(mergedKosherSaltPantry?.status).toBe("running_low");

    const deletedShadowPantry = db
      .select()
      .from(schema.pantryItems)
      .where(eq(schema.pantryItems.canonicalIngredientId, shadowSaltId))
      .get();
    expect(deletedShadowPantry).toBeUndefined();

    // Second reconciliation run should be completely idempotent
    const secondPass = reconcileRecipesAndPantryWithCatalog(db, store.id);
    expect(secondPass).toEqual({
      updatedRecipeIngredients: 0,
      updatedPantryItems: 0,
      mergedPantryItems: 0,
    });

    // Also verify status promotion running_low + in_stock -> in_stock
    db.insert(schema.pantryItems)
      .values({
        id: crypto.randomUUID(),
        canonicalIngredientId: shadowSaltId,
        status: "in_stock",
        location: "spice_rack",
        updatedAt: now,
      })
      .run();
    const promotionPass = reconcileRecipesAndPantryWithCatalog(db, store.id);
    expect(promotionPass.mergedPantryItems).toBe(1);
    const promotedKosherSalt = db
      .select()
      .from(schema.pantryItems)
      .where(eq(schema.pantryItems.canonicalIngredientId, kosherSalt.id))
      .get();
    expect(promotedKosherSalt?.status).toBe("in_stock");

    // Sync shopping list from plan: stocked "hot sauce" and "chili crisp" must NOT be added
    const syncRes = syncShoppingListFromPlan(db, activePlan.id, store.id);
    const shopItems = db
      .select()
      .from(schema.shoppingListItems)
      .where(eq(schema.shoppingListItems.shoppingListId, syncRes.shoppingListId))
      .all();

    const names = shopItems.map((i) => i.displayName.toLowerCase());
    expect(names.some((n) => n.includes("hot sauce"))).toBe(false);
    expect(names.some((n) => n.includes("chili crisp"))).toBe(false);
  });

  it("handles intra-batch duplicate new canonical names and catalog aliases in upsertBulkPantryItems", () => {
    const sqlite = new Database(":memory:");
    sqlite.pragma("foreign_keys = ON");
    runMigrations(sqlite);
    const db = drizzle(sqlite, { schema });
    seedDatabaseIfEmpty(db);

    const store = getActiveStore(db);

    const saved = upsertBulkPantryItems(db, store.id, [
      {
        canonicalName: "yuzu kosho",
        displayName: "Yuzu Kosho",
        location: "fridge",
        status: "in_stock",
      },
      {
        canonicalName: "  Yuzu  Kosho ",
        displayName: "Yuzu Kosho",
        location: "fridge",
        status: "running_low",
      },
      {
        canonicalName: "salt",
        displayName: "Table Salt",
        location: "spice_rack",
        status: "in_stock",
      },
    ]);

    expect(saved).toBe(3);

    const yuzuCanonical = db
      .select()
      .from(schema.canonicalIngredients)
      .where(eq(schema.canonicalIngredients.canonicalName, "yuzu kosho"))
      .get();
    expect(yuzuCanonical).toBeDefined();

    const yuzuPantry = db
      .select()
      .from(schema.pantryItems)
      .where(eq(schema.pantryItems.canonicalIngredientId, yuzuCanonical!.id))
      .get();
    expect(yuzuPantry?.status).toBe("running_low");

    const kosherSalt = db
      .select()
      .from(schema.canonicalIngredients)
      .where(eq(schema.canonicalIngredients.canonicalName, "kosher salt"))
      .get()!;
    const kosherPantry = db
      .select()
      .from(schema.pantryItems)
      .where(eq(schema.pantryItems.canonicalIngredientId, kosherSalt.id))
      .get();
    expect(kosherPantry?.status).toBe("in_stock");
  });
});
