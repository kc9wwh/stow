import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import {
  canonicalIngredients,
  groceryTripItems,
  groceryTrips,
  mealPlanEntries,
  mealPlans,
  pantryItems,
  recipeIngredients,
  recipeRatings,
  recipes,
  shoppingListItems,
  shoppingLists,
  storeItems,
  stores,
  users,
} from "./schema";
import { loadBundledStoreBySlug } from "@/lib/stores/loader";
import { importStoreTemplate } from "@/lib/stores/importer";

function getIsoMonday(offsetWeeks = 0): string {
  const now = new Date();
  const day = now.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + diffToMonday + offsetWeeks * 7)
  );
  return monday.toISOString().slice(0, 10);
}

function shouldSeedDemoData(): boolean {
  const val = process.env.SEED_DEMO_DATA;
  if (val === undefined || val === "") return true;
  return val.toLowerCase() !== "false" && val !== "0";
}

export function seedDatabaseIfEmpty(db: BetterSQLite3Database<typeof schema>): void {
  const existingStore = db.select({ id: stores.id }).from(stores).limit(1).get();
  if (existingStore) {
    return;
  }

  const woodmans = loadBundledStoreBySlug("woodmans-altoona-wi");
  let primaryStoreId = "";

  if (woodmans) {
    const imported = importStoreTemplate(db, woodmans, {
      setPrimary: true,
      sourceTemplate: "woodmans-altoona-wi.json",
    });
    primaryStoreId = imported.storeId;
  }

  const now = new Date().toISOString();

  if (!shouldSeedDemoData()) {
    db.insert(users)
      .values({
        id: crypto.randomUUID(),
        name: "Household Leader",
        avatarEmoji: "🧑‍🍳",
        avatarColor: "#10b981",
        role: "leader",
        createdAt: now,
      })
      .run();
    return;
  }

  // 1. Starter Household Profiles
  const alexId = crypto.randomUUID();
  const samId = crypto.randomUUID();
  db.insert(users)
    .values([
      {
        id: alexId,
        name: "Alex",
        avatarEmoji: "🧑‍🍳",
        avatarColor: "#10b981",
        role: "leader",
        createdAt: now,
      },
      {
        id: samId,
        name: "Sam",
        avatarEmoji: "🥗",
        avatarColor: "#6366f1",
        role: "member",
        createdAt: now,
      },
    ])
    .run();

  // Lookup canonical ingredients by name
  const allCanonical = db.select().from(canonicalIngredients).all();
  const canonicalMap = new Map(allCanonical.map((c) => [c.canonicalName, c.id]));
  const getCanonicalId = (name: string): string | null =>
    canonicalMap.get(name.toLowerCase()) ?? null;

  // 2. Starter Pantry Items (demonstrating In Stock vs Running Low)
  const starterPantry: Array<{
    name: string;
    status: "in_stock" | "running_low" | "out_of_stock";
    location: "spice_rack" | "pantry" | "fridge" | "freezer";
  }> = [
    { name: "kosher salt", status: "in_stock", location: "spice_rack" },
    { name: "black pepper", status: "in_stock", location: "spice_rack" },
    { name: "garlic powder", status: "in_stock", location: "spice_rack" },
    { name: "olive oil", status: "in_stock", location: "pantry" },
    { name: "unsalted butter", status: "in_stock", location: "fridge" },
    { name: "smoked paprika", status: "running_low", location: "spice_rack" },
  ];

  for (const item of starterPantry) {
    const cid = getCanonicalId(item.name);
    if (!cid) continue;
    db.insert(pantryItems)
      .values({
        id: crypto.randomUUID(),
        canonicalIngredientId: cid,
        status: item.status,
        location: item.location,
        updatedByUserId: alexId,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();
  }

  // 3. Starter Overlapping Recipes
  const seedRecipes = [
    {
      id: crypto.randomUUID(),
      title: "Creamy Garlic Tuscan Chicken",
      description:
        "Pan-seared chicken breasts simmered in a rich garlic, spinach, cherry tomato, and parmesan cream sauce.",
      servings: 4,
      prepTimeMinutes: 10,
      cookTimeMinutes: 25,
      tags: ["weeknight", "high-protein", "skillet"],
      instructions: [
        "Season chicken breasts with kosher salt, black pepper, and Italian seasoning.",
        "Sear chicken in olive oil over medium-high heat until golden and cooked through (5–6 min per side); transfer to a plate.",
        "Saute minced garlic and halved cherry tomatoes in the same skillet for 2 minutes.",
        "Pour in heavy cream and simmer 3 minutes, then stir in parmesan cheese and baby spinach until wilted.",
        "Return chicken to the skillet, spoon sauce over top, and serve warm.",
      ],
      ingredients: [
        { rawText: "1.5 lb chicken breast", name: "chicken breast", qty: 1.5, unit: "lb" },
        { rawText: "1 cup heavy cream", name: "heavy cream", qty: 1, unit: "cup" },
        { rawText: "4 cloves garlic, minced", name: "garlic", qty: 4, unit: "clove", prep: "minced" },
        { rawText: "3 oz baby spinach", name: "baby spinach", qty: 3, unit: "oz" },
        { rawText: "1 pint cherry tomatoes, halved", name: "cherry tomatoes", qty: 1, unit: "pint", prep: "halved" },
        { rawText: "2 oz parmesan cheese, grated", name: "parmesan cheese", qty: 2, unit: "oz", prep: "grated" },
        { rawText: "2 tbsp olive oil", name: "olive oil", qty: 2, unit: "tbsp" },
        { rawText: "1 tsp italian seasoning", name: "italian seasoning", qty: 1, unit: "tsp" },
        { rawText: "1 tsp kosher salt", name: "kosher salt", qty: 1, unit: "tsp" },
      ],
    },
    {
      id: crypto.randomUUID(),
      title: "Garlic Parmesan Mashed Potatoes",
      description:
        "Fluffy Wisconsin russet mashed potatoes folded with roasted garlic, butter, heavy cream, and parmesan.",
      servings: 4,
      prepTimeMinutes: 15,
      cookTimeMinutes: 20,
      tags: ["side", "comfort-food"],
      instructions: [
        "Peel and cube russet potatoes into 1-inch chunks and boil in salted water for 15–18 minutes until fork-tender.",
        "Drain well and return potatoes to the warm pot.",
        "Warm butter, heavy cream, and minced garlic gently until melted.",
        "Mash potatoes with the warm cream mixture, parmesan cheese, kosher salt, and black pepper.",
      ],
      ingredients: [
        { rawText: "2.5 lb russet potatoes", name: "russet potatoes", qty: 2.5, unit: "lb" },
        { rawText: "0.5 cup heavy cream", name: "heavy cream", qty: 0.5, unit: "cup" },
        { rawText: "4 tbsp unsalted butter", name: "unsalted butter", qty: 4, unit: "tbsp" },
        { rawText: "3 cloves garlic", name: "garlic", qty: 3, unit: "clove" },
        { rawText: "1.5 oz parmesan cheese", name: "parmesan cheese", qty: 1.5, unit: "oz" },
        { rawText: "1 tsp kosher salt", name: "kosher salt", qty: 1, unit: "tsp" },
        { rawText: "0.5 tsp black pepper", name: "black pepper", qty: 0.5, unit: "tsp" },
      ],
    },
    {
      id: crypto.randomUUID(),
      title: "Smoky Paprika Chicken Fajitas",
      description:
        "Fast sheet-pan or skillet chicken fajitas tossed with bell peppers, sweet yellow onions, lime, and smoky spices.",
      servings: 4,
      prepTimeMinutes: 15,
      cookTimeMinutes: 15,
      tags: ["mexican", "quick", "weeknight"],
      instructions: [
        "Slice chicken breast, bell peppers, and yellow onion into thin strips.",
        "Toss with olive oil, smoked paprika, ground cumin, garlic powder, and kosher salt.",
        "Sear in a hot skillet for 10–12 minutes until charred at the edges and chicken reaches 165°F.",
        "Finish with fresh lime juice and serve inside warm flour tortillas.",
      ],
      ingredients: [
        { rawText: "1.5 lb chicken breast", name: "chicken breast", qty: 1.5, unit: "lb" },
        { rawText: "2 tsp smoked paprika", name: "smoked paprika", qty: 2, unit: "tsp" },
        { rawText: "1 tsp ground cumin", name: "ground cumin", qty: 1, unit: "tsp" },
        { rawText: "2 bell pepper, sliced", name: "bell pepper", qty: 2, unit: "each", prep: "sliced" },
        { rawText: "1 yellow onion, sliced", name: "yellow onion", qty: 1, unit: "each", prep: "sliced" },
        { rawText: "1 lime", name: "lime", qty: 1, unit: "each" },
        { rawText: "8 flour tortillas", name: "flour tortillas", qty: 8, unit: "each" },
        { rawText: "2 tbsp olive oil", name: "olive oil", qty: 2, unit: "tbsp" },
        { rawText: "1 tsp garlic powder", name: "garlic powder", qty: 1, unit: "tsp" },
      ],
    },
    {
      id: crypto.randomUUID(),
      title: "One-Pot Italian Sausage Rigatoni",
      description:
        "Hearty weeknight pasta with browned Italian sausage, crushed tomatoes, garlic, a splash of cream, and red pepper flakes.",
      servings: 6,
      prepTimeMinutes: 10,
      cookTimeMinutes: 25,
      tags: ["pasta", "one-pot", "family-favorite"],
      instructions: [
        "Brown Italian sausage in a Dutch oven over medium heat, breaking into crumbles.",
        "Add diced yellow onion, minced garlic, and red pepper flakes; cook 4 minutes.",
        "Stir in crushed tomatoes, 2 cups water, and rigatoni. Simmer covered 14 minutes until pasta is al dente.",
        "Stir in heavy cream and parmesan cheese before serving.",
      ],
      ingredients: [
        { rawText: "1 lb italian sausage", name: "italian sausage", qty: 1, unit: "lb" },
        { rawText: "16 oz rigatoni", name: "rigatoni", qty: 16, unit: "oz" },
        { rawText: "28 oz crushed tomatoes", name: "crushed tomatoes", qty: 28, unit: "oz" },
        { rawText: "1 yellow onion, diced", name: "yellow onion", qty: 1, unit: "each", prep: "diced" },
        { rawText: "4 cloves garlic", name: "garlic", qty: 4, unit: "clove" },
        { rawText: "0.5 cup heavy cream", name: "heavy cream", qty: 0.5, unit: "cup" },
        { rawText: "1.5 oz parmesan cheese", name: "parmesan cheese", qty: 1.5, unit: "oz" },
        { rawText: "0.5 tsp red pepper flakes", name: "red pepper flakes", qty: 0.5, unit: "tsp" },
        { rawText: "1 tbsp olive oil", name: "olive oil", qty: 1, unit: "tbsp" },
      ],
    },
  ];

  for (const r of seedRecipes) {
    db.insert(recipes)
      .values({
        id: r.id,
        title: r.title,
        description: r.description,
        servings: r.servings,
        prepTimeMinutes: r.prepTimeMinutes,
        cookTimeMinutes: r.cookTimeMinutes,
        sourceType: "manual",
        instructionsJson: JSON.stringify(r.instructions),
        tagsJson: JSON.stringify(r.tags),
        createdByUserId: alexId,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    r.ingredients.forEach((ing, idx) => {
      db.insert(recipeIngredients)
        .values({
          id: crypto.randomUUID(),
          recipeId: r.id,
          canonicalIngredientId: getCanonicalId(ing.name),
          rawText: ing.rawText,
          canonicalNameFallback: ing.name,
          quantity: ing.qty,
          unit: ing.unit,
          prepNote: ing.prep ?? null,
          isOptional: 0,
          sortOrder: idx,
        })
        .run();
    });
  }

  // 4. Starter Per-Person Ratings
  db.insert(recipeRatings)
    .values([
      {
        id: crypto.randomUUID(),
        recipeId: seedRecipes[0].id,
        userId: alexId,
        stars: 5,
        wouldMakeAgain: 1,
        notes: "Doubled the garlic and served over mashed potatoes—sauce was incredible.",
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        recipeId: seedRecipes[0].id,
        userId: samId,
        stars: 4,
        wouldMakeAgain: 1,
        notes: "Great weeknight meal, could use an extra pinch of red pepper flakes.",
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        recipeId: seedRecipes[3].id,
        userId: alexId,
        stars: 5,
        wouldMakeAgain: 1,
        notes: "Zero extra pots to wash and leftovers reheat nicely.",
        updatedAt: now,
      },
    ])
    .run();

  // 5. Current Week Meal Plan (Tuscan Chicken + Mashed Potatoes + Fajitas)
  const currentWeek = getIsoMonday(0);
  const currentPlanId = crypto.randomUUID();
  db.insert(mealPlans)
    .values({
      id: currentPlanId,
      weekStartDate: currentWeek,
      title: `Week of ${currentWeek}`,
      status: "active",
      createdAt: now,
      updatedAt: now,
    })
    .run();

  db.insert(mealPlanEntries)
    .values([
      {
        id: crypto.randomUUID(),
        mealPlanId: currentPlanId,
        recipeId: seedRecipes[0].id,
        dayOfWeek: 1,
        mealSlot: "dinner",
        sortOrder: 0,
      },
      {
        id: crypto.randomUUID(),
        mealPlanId: currentPlanId,
        recipeId: seedRecipes[1].id,
        dayOfWeek: 1,
        mealSlot: "dinner",
        sortOrder: 1,
      },
      {
        id: crypto.randomUUID(),
        mealPlanId: currentPlanId,
        recipeId: seedRecipes[2].id,
        dayOfWeek: 3,
        mealSlot: "dinner",
        sortOrder: 0,
      },
    ])
    .run();

  // 6. Previous Week Meal Plan + Completed Grocery Trip for History Dashboard
  const lastWeek = getIsoMonday(-1);
  const lastPlanId = crypto.randomUUID();
  const lastWeekIso = `${lastWeek}T18:30:00.000Z`;
  db.insert(mealPlans)
    .values({
      id: lastPlanId,
      weekStartDate: lastWeek,
      title: `Week of ${lastWeek}`,
      status: "archived",
      createdAt: lastWeekIso,
      updatedAt: lastWeekIso,
    })
    .run();

  db.insert(mealPlanEntries)
    .values([
      {
        id: crypto.randomUUID(),
        mealPlanId: lastPlanId,
        recipeId: seedRecipes[3].id,
        dayOfWeek: 2,
        mealSlot: "dinner",
        cookedAt: lastWeekIso,
        sortOrder: 0,
      },
      {
        id: crypto.randomUUID(),
        mealPlanId: lastPlanId,
        recipeId: seedRecipes[0].id,
        dayOfWeek: 4,
        mealSlot: "dinner",
        cookedAt: lastWeekIso,
        sortOrder: 0,
      },
    ])
    .run();

  if (primaryStoreId) {
    const tripId = crypto.randomUUID();
    const heavyCreamItem = db
      .select()
      .from(storeItems)
      .where(eq(storeItems.storeId, primaryStoreId))
      .all()
      .find((item) => item.productName.toLowerCase().includes("heavy whipping cream"));

    db.insert(groceryTrips)
      .values({
        id: tripId,
        storeId: primaryStoreId,
        tripDate: lastWeek,
        estimatedTotalCents: 2850,
        actualTotalCents: 2714,
        entryMethod: "receipt_scan",
        notes: "Weekly Woodman's Altoona run",
        createdByUserId: alexId,
        createdAt: lastWeekIso,
      })
      .run();

    db.insert(groceryTripItems)
      .values([
        {
          id: crypto.randomUUID(),
          tripId,
          storeItemId: heavyCreamItem?.id ?? null,
          rawReceiptLabel: "KEMPS HVY CRM",
          quantity: 1,
          priceCents: 349,
          priceUpdatedCatalog: 0,
        },
        {
          id: crypto.randomUUID(),
          tripId,
          storeItemId: null,
          rawReceiptLabel: "BARILLA RIGATONI 16Z",
          quantity: 1,
          priceCents: 179,
          priceUpdatedCatalog: 0,
        },
      ])
      .run();
  }
}

export function clearDemoDataAndStartFresh(db: BetterSQLite3Database<typeof schema>): {
  leaderUserId: string;
} {
  const now = new Date().toISOString();
  const leaderId = crypto.randomUUID();

  db.transaction((tx) => {
    tx.delete(groceryTripItems).run();
    tx.delete(groceryTrips).run();
    tx.delete(shoppingListItems).run();
    tx.delete(shoppingLists).run();
    tx.delete(mealPlanEntries).run();
    tx.delete(mealPlans).run();
    tx.delete(recipeRatings).run();
    tx.delete(recipeIngredients).run();
    tx.delete(recipes).run();
    tx.delete(pantryItems).run();
    tx.delete(users).run();

    tx.insert(users)
      .values({
        id: leaderId,
        name: "Household Leader",
        avatarEmoji: "🧑‍🍳",
        avatarColor: "#10b981",
        role: "leader",
        createdAt: now,
      })
      .run();
  });

  return { leaderUserId: leaderId };
}
