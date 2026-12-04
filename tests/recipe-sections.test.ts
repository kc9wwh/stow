import Database from "better-sqlite3";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { describe, expect, it } from "vitest";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { seedDatabaseIfEmpty } from "@/db/seed";
import { MockAIProvider } from "@/lib/ai/mock";
import { calculateMealPlanPricing } from "@/lib/pricing/engine";
import { updateRecipeInDb } from "@/lib/recipes/helpers";
import {
  detectIngredientSectionHeader,
  groupIngredientsBySection,
  normalizeSectionName,
  orderIngredientsBySection,
  parseIngredientsWithSections,
  splitExistingHeaderRowsIntoSections,
} from "@/lib/recipes/sections";
import {
  extractHtmlIngredientSections,
  extractRecipeFromJsonLd,
} from "@/lib/recipes/url-scraper";
import { getActiveStore } from "@/lib/stores/active";

describe("Recipe section normalization & header detection", () => {
  it("normalizes markdown, brackets, dividers, and trailing colons", () => {
    expect(normalizeSectionName("## For the Sauce:")).toBe("For the Sauce");
    expect(normalizeSectionName("**Spicy Mayo:**")).toBe("Spicy Mayo");
    expect(normalizeSectionName("[Chicken Marinade]")).toBe("Chicken Marinade");
    expect(normalizeSectionName("--- Glaze ---")).toBe("Glaze");
    expect(normalizeSectionName("   ")).toBeNull();
    expect(normalizeSectionName(null)).toBeNull();
  });

  it("detects explicit section headers across common formats", () => {
    expect(detectIngredientSectionHeader("For the Sauce:")).toBe("For the Sauce");
    expect(detectIngredientSectionHeader("Spicy Mayo:")).toBe("Spicy Mayo");
    expect(detectIngredientSectionHeader("## Chicken Marinade")).toBe("Chicken Marinade");
    expect(detectIngredientSectionHeader("**Assembly:**")).toBe("Assembly");
    expect(detectIngredientSectionHeader("[To Serve]")).toBe("To Serve");
    expect(detectIngredientSectionHeader("--- Glaze ---")).toBe("Glaze");
    expect(detectIngredientSectionHeader("For the chicken")).toBe("For the chicken");
    expect(detectIngredientSectionHeader("For serving")).toBe("For serving");
  });

  it("rejects recipe meta headings and actual ingredient lines", () => {
    expect(detectIngredientSectionHeader("Ingredients:")).toBeNull();
    expect(detectIngredientSectionHeader("Instructions:")).toBeNull();
    expect(detectIngredientSectionHeader("1 cup milk")).toBeNull();
    expect(detectIngredientSectionHeader("1/2 tsp salt and pepper to taste")).toBeNull();
    expect(detectIngredientSectionHeader("salt and pepper to taste")).toBeNull();
    expect(detectIngredientSectionHeader("olive oil for frying")).toBeNull();
    expect(detectIngredientSectionHeader("For 2 cups broth:")).toBeNull();
  });
});

describe("Multi-component ingredient parsing & grouping", () => {
  it("parses ReciMe-style Chicken Sandwich with colon headers, blank-line headers, and shared ingredients", () => {
    const raw = `
For the Chicken:
1.5 lb chicken thighs
1 tsp smoked paprika
1 tsp kosher salt

Spicy Mayo
1/2 cup mayonnaise
1 tbsp sriracha
1/2 tsp smoked paprika

For serving
4 brioche buns
pickles
`;
    const parsed = parseIngredientsWithSections(raw);
    expect(parsed).toHaveLength(8);

    expect(parsed.slice(0, 3).map((p) => p.section)).toEqual([
      "For the Chicken",
      "For the Chicken",
      "For the Chicken",
    ]);
    expect(parsed.slice(3, 6).map((p) => p.section)).toEqual([
      "Spicy Mayo",
      "Spicy Mayo",
      "Spicy Mayo",
    ]);
    expect(parsed.slice(6).map((p) => p.section)).toEqual([
      "For serving",
      "For serving",
    ]);

    // Shared ingredient appears separately in both components
    const paprikaRows = parsed.filter((p) => p.canonicalName === "smoked paprika");
    expect(paprikaRows).toHaveLength(2);
    expect(paprikaRows.map((p) => p.section)).toEqual([
      "For the Chicken",
      "Spicy Mayo",
    ]);
    expect(parsed[parsed.length - 1].rawText).toBe("pickles");
  });

  it("keeps flat unsectioned ingredient lists with section null", () => {
    const raw = `1 lb rigatoni
1 cup heavy cream
salt and pepper`;
    const parsed = parseIngredientsWithSections(raw);
    expect(parsed).toHaveLength(3);
    expect(parsed.every((p) => p.section === null)).toBe(true);
  });

  it("splits existing header rows and orders grouped sections cleanly", () => {
    const split = splitExistingHeaderRowsIntoSections([
      { rawText: "For the Marinade:", section: null },
      { rawText: "1 lb chicken", section: null },
      { rawText: "Sauce:", section: null },
      { rawText: "1/2 cup mayo", section: null },
    ]);
    expect(split.detectedHeaders).toBe(2);
    expect(split.items).toHaveLength(2);
    expect(split.items[0].section).toBe("For the Marinade");
    expect(split.items[1].section).toBe("Sauce");

    const grouped = groupIngredientsBySection([
      { id: "1", section: "Sauce" },
      { id: "2", section: "Marinade" },
      { id: "3", section: "sauce" },
      { id: "4", section: null },
    ]);
    expect(grouped.map((g) => g.section)).toEqual(["Sauce", "Marinade", null]);
    expect(grouped[0].items.map((x) => x.item.id)).toEqual(["1", "3"]);

    const ordered = orderIngredientsBySection([
      { id: "1", section: "Sauce" },
      { id: "2", section: "Marinade" },
      { id: "3", section: "sauce" },
    ]);
    expect(ordered.map((x) => x.id)).toEqual(["1", "3", "2"]);
  });
});

describe("MockAIProvider & URL scraper section preservation", () => {
  it("preserves sections in MockAIProvider photo and text extraction", async () => {
    const ai = new MockAIProvider();

    const photoRecipe = await ai.extractRecipeFromPhotos([]);
    expect(photoRecipe.ingredients.some((i) => i.section === "Salmon & Bowls")).toBe(true);
    expect(photoRecipe.ingredients.some((i) => i.section === "Honey Garlic Glaze")).toBe(
      true
    );

    const textRecipe = await ai.parseRecipeFromText(`Crispy Chicken Sandwich
Ingredients:
For the Chicken:
1 lb chicken breast
1 tsp smoked paprika

Spicy Mayo
1/2 cup mayonnaise
1 tbsp sriracha

Instructions:
1. Cook chicken.
2. Mix mayo.`);

    expect(textRecipe.title).toBe("Crispy Chicken Sandwich");
    expect(textRecipe.ingredients).toHaveLength(4);
    expect(textRecipe.ingredients.map((i) => i.section)).toEqual([
      "For the Chicken",
      "For the Chicken",
      "Spicy Mayo",
      "Spicy Mayo",
    ]);
    expect(textRecipe.instructions).toHaveLength(2);
  });

  it("extracts inline section header strings from JSON-LD recipeIngredient", () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "Recipe",
            "name": "Test Tacos",
            "recipeIngredient": [
              "For the Beef:",
              "1 lb ground beef",
              "1 tsp cumin",
              "For the Crema:",
              "1/2 cup sour cream"
            ],
            "recipeInstructions": ["Cook beef.", "Top with crema."]
          }
        </script>
      </head></html>`;

    const recipe = extractRecipeFromJsonLd(html);
    expect(recipe).not.toBeNull();
    expect(recipe!.ingredients).toHaveLength(3);
    expect(recipe!.ingredients.map((i) => i.section)).toEqual([
      "For the Beef",
      "For the Beef",
      "For the Crema",
    ]);
  });

  it("enriches flat JSON-LD ingredients from WP Recipe Maker and generic HTML headings including duplicates", () => {
    const wprmHtml = `
      <html>
        <head>
          <script type="application/ld+json">
            {
              "@type": "Recipe",
              "name": "Chicken Sandwich",
              "recipeIngredient": [
                "1 lb chicken breast",
                "1 tsp smoked paprika",
                "1/2 cup mayonnaise",
                "1 tsp smoked paprika"
              ],
              "recipeInstructions": ["Cook", "Serve"]
            }
          </script>
        </head>
        <body>
          <div class="wprm-recipe-ingredients-container">
            <div class="wprm-recipe-ingredient-group">
              <h4 class="wprm-recipe-group-name">Chicken Marinade</h4>
              <ul class="wprm-recipe-ingredients">
                <li class="wprm-recipe-ingredient"><span>1</span> <span>lb</span> chicken breast</li>
                <li class="wprm-recipe-ingredient">1 tsp smoked paprika</li>
              </ul>
            </div>
            <div class="wprm-recipe-ingredient-group">
              <h4 class="wprm-recipe-group-name">Spicy Mayo</h4>
              <ul class="wprm-recipe-ingredients">
                <li class="wprm-recipe-ingredient">1/2 cup mayonnaise</li>
                <li class="wprm-recipe-ingredient">1 tsp smoked paprika</li>
              </ul>
            </div>
          </div>
        </body>
      </html>`;

    const htmlSections = extractHtmlIngredientSections(wprmHtml);
    expect(htmlSections).toHaveLength(4);
    expect(htmlSections.map((h) => h.section)).toEqual([
      "Chicken Marinade",
      "Chicken Marinade",
      "Spicy Mayo",
      "Spicy Mayo",
    ]);

    const wprmRecipe = extractRecipeFromJsonLd(wprmHtml);
    expect(wprmRecipe).not.toBeNull();
    expect(wprmRecipe!.ingredients.map((i) => i.section)).toEqual([
      "Chicken Marinade",
      "Chicken Marinade",
      "Spicy Mayo",
      "Spicy Mayo",
    ]);

    const genericHtml = `
      <html>
        <head>
          <script type="application/ld+json">
            {
              "@type": "Recipe",
              "name": "Bowl",
              "recipeIngredient": [
                "1 cup jasmine rice",
                "1 tsp salt",
                "1/2 cup soy sauce",
                "1 tsp salt"
              ],
              "recipeInstructions": ["Make rice", "Make sauce"]
            }
          </script>
        </head>
        <body>
          <h2>Ingredients</h2>
          <h4>Base</h4>
          <ul>
            <li>1 cup jasmine rice</li>
            <li>1 tsp salt</li>
          </ul>
          <h4>Glaze</h4>
          <ul>
            <li>1/2 cup soy sauce</li>
            <li>1 tsp salt</li>
          </ul>
          <h2>Instructions</h2>
          <ol><li>Cook.</li></ol>
        </body>
      </html>`;

    const genericRecipe = extractRecipeFromJsonLd(genericHtml);
    expect(genericRecipe).not.toBeNull();
    expect(genericRecipe!.ingredients.map((i) => i.section)).toEqual([
      "Base",
      "Base",
      "Glaze",
      "Glaze",
    ]);
  });
});

describe("SQLite migration, recipe PATCH persistence & pricing pooling", () => {
  it("adds section column cleanly to legacy recipe_ingredients table without data loss", () => {
    const sqlite = new Database(":memory:");
    sqlite.exec(`
      CREATE TABLE recipes (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        servings INTEGER NOT NULL DEFAULT 4,
        prep_time_minutes INTEGER,
        cook_time_minutes INTEGER,
        source_type TEXT NOT NULL DEFAULT 'manual',
        source_url TEXT,
        image_path TEXT,
        instructions_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_by_user_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE recipe_ingredients (
        id TEXT PRIMARY KEY NOT NULL,
        recipe_id TEXT NOT NULL,
        canonical_ingredient_id TEXT,
        raw_text TEXT NOT NULL,
        canonical_name_fallback TEXT NOT NULL,
        quantity REAL,
        unit TEXT,
        prep_note TEXT,
        is_optional INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO recipes (id, title, created_at, updated_at) VALUES ('r-legacy', 'Legacy Soup', '2025-01-01', '2025-01-01');
      INSERT INTO recipe_ingredients (id, recipe_id, raw_text, canonical_name_fallback) VALUES ('ri-1', 'r-legacy', '1 cup broth', 'broth');
    `);

    runMigrations(sqlite);

    const cols = sqlite
      .prepare("PRAGMA table_info(recipe_ingredients)")
      .all() as Array<{ name: string }>;
    expect(cols.some((c) => c.name === "section")).toBe(true);

    const db = drizzle(sqlite, { schema });
    const row = db
      .select()
      .from(schema.recipeIngredients)
      .where(eq(schema.recipeIngredients.id, "ri-1"))
      .get();
    expect(row?.rawText).toBe("1 cup broth");
    expect(row?.section).toBeNull();
  });

  it("persists updated ingredient sections, sortOrder, canonical links, and pricing via updateRecipeInDb", () => {
    const sqlite = new Database(":memory:");
    sqlite.pragma("foreign_keys = ON");
    runMigrations(sqlite);
    const db = drizzle(sqlite, { schema });
    seedDatabaseIfEmpty(db);

    const store = getActiveStore(db);
    const recipe = db.select().from(schema.recipes).limit(1).get()!;

    const updated = updateRecipeInDb(db, store.id, recipe.id, {
      ingredients: [
        { rawText: "1/2 cup heavy cream", section: "Cream Sauce" },
        { rawText: "1 lb chicken breast", section: "Chicken" },
        { rawText: "1 tsp smoked paprika", section: "cream sauce" },
      ],
    });

    expect(updated).not.toBeNull();
    expect(updated!.ingredients).toHaveLength(3);

    const persisted = db
      .select()
      .from(schema.recipeIngredients)
      .where(eq(schema.recipeIngredients.recipeId, recipe.id))
      .orderBy(asc(schema.recipeIngredients.sortOrder))
      .all();

    expect(persisted.map((i) => i.section)).toEqual([
      "Cream Sauce",
      "Cream Sauce",
      "Chicken",
    ]);
    expect(persisted.map((i) => i.sortOrder)).toEqual([0, 1, 2]);
    expect(persisted[0].canonicalIngredientId).toBeTruthy();
    expect(updated!.pricing.estimatedCheckoutCents).toBeGreaterThan(0);
  });

  it("pools identical ingredients split across sections without double-counting mealsUsing", () => {
    const result = calculateMealPlanPricing({
      meals: [
        {
          recipeId: "r-multi",
          recipeTitle: "Crispy Chicken Sandwich",
          baseServings: 4,
          ingredients: [
            {
              canonicalIngredientId: "c-garlic-powder",
              canonicalNameFallback: "garlic powder",
              rawText: "1 tsp garlic powder",
              quantity: 1,
              unit: "tsp",
            },
            {
              canonicalIngredientId: "c-garlic-powder",
              canonicalNameFallback: "garlic powder",
              rawText: "0.5 tsp garlic powder",
              quantity: 0.5,
              unit: "tsp",
            },
          ],
        },
      ],
      canonicalIngredients: [
        {
          id: "c-garlic-powder",
          canonicalName: "garlic powder",
          displayName: "Garlic Powder",
          category: "Spices",
          gramsPerCup: 150,
        },
      ],
      storeItems: [
        {
          id: "si-gp",
          aisleId: "a-spices",
          aisleName: "Spices",
          aisleSortOrder: 50,
          canonicalIngredientId: "c-garlic-powder",
          productName: "Badia Garlic Powder",
          packageLabel: "3 oz jar",
          packageQty: 3,
          packageUnit: "oz",
          priceCents: 249,
          isPreferred: true,
        },
      ],
      pantryItems: [],
    });

    expect(result.itemsToBuy).toHaveLength(1);
    expect(result.itemsToBuy[0].requiredQtySummary).toBe("1.5 tsp");
    expect(result.itemsToBuy[0].mealsUsing).toHaveLength(1);
    expect(result.itemsToBuy[0].packagesToBuy).toBe(1);
  });
});
