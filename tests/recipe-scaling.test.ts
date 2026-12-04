import Database from "better-sqlite3";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { describe, expect, it } from "vitest";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { seedDatabaseIfEmpty } from "@/db/seed";
import { getRecipeSummaryMetrics, updateRecipeInDb } from "@/lib/recipes/helpers";
import {
  formatScaledQuantity,
  scaleIngredientRawText,
  scaleQuantityValue,
  scaleRecipeIngredients,
} from "@/lib/recipes/scaling";
import { getActiveStore } from "@/lib/stores/active";

describe("Recipe quantity formatting & rawText scaling", () => {
  it("formats culinary fractions, mixed numbers, and clean decimals", () => {
    expect(formatScaledQuantity(2)).toBe("2");
    expect(formatScaledQuantity(0.5)).toBe("1/2");
    expect(formatScaledQuantity(1.5)).toBe("1 1/2");
    expect(formatScaledQuantity(0.25)).toBe("1/4");
    expect(formatScaledQuantity(0.75)).toBe("3/4");
    expect(formatScaledQuantity(1 / 3)).toBe("1/3");
    expect(formatScaledQuantity(2 / 3)).toBe("2/3");
    expect(formatScaledQuantity(0.125)).toBe("1/8");
    expect(formatScaledQuantity(0.625)).toBe("5/8");
    expect(formatScaledQuantity(0.2)).toBe("0.2");
    expect(formatScaledQuantity(1.2)).toBe("1.2");
    expect(formatScaledQuantity(0.004)).toBe("0.004");
  });

  it("scales leading quantities and unit plurality without corrupting parenthetical package sizes", () => {
    expect(scaleIngredientRawText("1 lb salmon fillets", 4, 2)).toBe(
      "1/2 lb salmon fillets"
    );
    expect(scaleIngredientRawText("1.5 cups jasmine rice", 4, 2)).toBe(
      "3/4 cup jasmine rice"
    );
    expect(scaleIngredientRawText("3 cloves garlic, minced", 4, 2)).toBe(
      "1 1/2 cloves garlic, minced"
    );
    expect(scaleIngredientRawText("3 cloves garlic, minced", 6, 2)).toBe(
      "1 clove garlic, minced"
    );
    expect(scaleIngredientRawText("1 (15 oz) can black beans", 4, 2)).toBe(
      "1/2 (15 oz) can black beans"
    );
    expect(scaleIngredientRawText("1 (15 oz) can black beans", 2, 4)).toBe(
      "2 (15 oz) cans black beans"
    );
    expect(scaleIngredientRawText("2 (14.5 oz) cans diced tomatoes", 4, 2)).toBe(
      "1 (14.5 oz) can diced tomatoes"
    );
  });

  it("handles mixed fractions, unicode fractions, ranges, attached metric units, and unquantified lines", () => {
    expect(scaleIngredientRawText("1 1/2 cups broth", 2, 4)).toBe("3 cups broth");
    expect(scaleIngredientRawText("½ cup mayonnaise", 4, 2)).toBe("1/4 cup mayonnaise");
    expect(scaleIngredientRawText("1½ cups milk", 2, 4)).toBe("3 cups milk");
    expect(scaleIngredientRawText("2-4 cloves garlic", 4, 2)).toBe("1-2 cloves garlic");
    expect(scaleIngredientRawText("1 to 2 tbsp olive oil", 2, 4)).toBe(
      "2 to 4 tbsp olive oil"
    );
    expect(scaleIngredientRawText("200g flour", 4, 2)).toBe("100g flour");
    expect(scaleIngredientRawText("1-inch piece fresh ginger", 4, 2)).toBe(
      "1-inch piece fresh ginger"
    );
    expect(scaleIngredientRawText("salt and pepper to taste", 4, 2)).toBe(
      "salt and pepper to taste"
    );
    expect(scaleIngredientRawText("olive oil for frying", 4, 8)).toBe(
      "olive oil for frying"
    );
    expect(scaleIngredientRawText("1.5 cups jasmine rice", 4, 4)).toBe(
      "1.5 cups jasmine rice"
    );
  });

  it("scales ingredient lists from baseline cleanly and preserves metadata", () => {
    const base = [
      {
        id: "ing-1",
        rawText: "1.5 lb chicken breast",
        quantity: 1.5,
        unit: "lb",
        section: "For the Chicken",
      },
      {
        id: "ing-2",
        rawText: "salt to taste",
        quantity: null,
        unit: null,
        section: "For the Chicken",
      },
    ];

    const halved = scaleRecipeIngredients(base, 4, 2);
    expect(halved[0]).toEqual({
      id: "ing-1",
      rawText: "3/4 lb chicken breast",
      quantity: 0.75,
      unit: "lb",
      section: "For the Chicken",
    });
    expect(halved[1]).toEqual(base[1]);

    // Scaling back from original baseline avoids cumulative rounding drift
    const thirds = scaleRecipeIngredients(base, 4, 3);
    expect(thirds[0].quantity).toBeCloseTo(1.125, 4);
    expect(thirds[0].rawText).toBe("1 1/8 lb chicken breast");

    expect(scaleQuantityValue(0.01, 10, 1)).toBeGreaterThan(0);
  });
});

describe("Recipe scaling DB integration (pricing & persistence)", () => {
  it("computes scaled recipe pricing via servingsOverride and persists scaled recipe via updateRecipeInDb", () => {
    const sqlite = new Database(":memory:");
    sqlite.pragma("foreign_keys = ON");
    runMigrations(sqlite);
    const db = drizzle(sqlite, { schema });
    seedDatabaseIfEmpty(db);

    const store = getActiveStore(db);
    const recipe = db
      .select()
      .from(schema.recipes)
      .where(eq(schema.recipes.title, "Creamy Garlic Tuscan Chicken"))
      .get()!;

    const baseMetrics = getRecipeSummaryMetrics(
      db,
      recipe.id,
      recipe.servings,
      recipe.title,
      store.id
    );
    const doubledMetrics = getRecipeSummaryMetrics(
      db,
      recipe.id,
      recipe.servings,
      recipe.title,
      store.id,
      8
    );

    expect(doubledMetrics.pricing.totalServings).toBe(8);
    expect(doubledMetrics.pricing.estimatedCheckoutCents).toBeGreaterThan(
      baseMetrics.pricing.estimatedCheckoutCents
    );

    const ings = db
      .select()
      .from(schema.recipeIngredients)
      .where(eq(schema.recipeIngredients.recipeId, recipe.id))
      .orderBy(asc(schema.recipeIngredients.sortOrder))
      .all();

    const scaled = scaleRecipeIngredients(ings, recipe.servings, 2);
    const updated = updateRecipeInDb(db, store.id, recipe.id, {
      servings: 2,
      ingredients: scaled.map((ing) => ({
        id: ing.id,
        rawText: ing.rawText,
        canonicalName: ing.canonicalNameFallback,
        quantity: ing.quantity,
        unit: ing.unit,
        prepNote: ing.prepNote,
        section: ing.section,
        isOptional: ing.isOptional === 1,
      })),
    })!;

    expect(updated.servings).toBe(2);
    expect(updated.ingredients[0].id).toBe(ings[0].id);
    expect(updated.ingredients[0].rawText).toBe("3/4 lb chicken breast");
    expect(updated.ingredients[0].quantity).toBe(0.75);
    expect(updated.ingredients[1].rawText).toBe("1/2 cup heavy cream");
    expect(updated.ingredients[1].quantity).toBe(0.5);

    sqlite.close();
  });
});
