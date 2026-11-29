import { describe, expect, it } from "vitest";
import { calculateMealPlanPricing } from "@/lib/pricing/engine";
import { convertQuantity } from "@/lib/pricing/units";
import type {
  PricingCanonicalIngredient,
  PricingPantryItem,
  PricingStoreItem,
} from "@/lib/pricing/types";

const CANONICAL: PricingCanonicalIngredient[] = [
  {
    id: "c-cream",
    canonicalName: "heavy cream",
    displayName: "Heavy Whipping Cream",
    category: "Dairy",
    gramsPerCup: 238,
    aliases: ["heavy whipping cream"],
  },
  {
    id: "c-paprika",
    canonicalName: "smoked paprika",
    displayName: "Smoked Paprika",
    category: "Spices",
    gramsPerCup: 110,
    aliases: ["paprika"],
  },
  {
    id: "c-chicken",
    canonicalName: "chicken breast",
    displayName: "Chicken Breast",
    category: "Meat",
  },
  {
    id: "c-garlic",
    canonicalName: "garlic",
    displayName: "Garlic",
    category: "Produce",
    gramsPerEach: 5,
  },
];

const STORE_ITEMS: PricingStoreItem[] = [
  {
    id: "si-cream",
    aisleId: "a-dairy",
    aisleName: "Dairy",
    aisleSortOrder: 110,
    canonicalIngredientId: "c-cream",
    productName: "Kemps Heavy Cream",
    packageLabel: "1 pint carton",
    packageQty: 1,
    packageUnit: "pint",
    priceCents: 349,
    isPreferred: true,
  },
  {
    id: "si-paprika",
    aisleId: "a-spices",
    aisleName: "Spices",
    aisleSortOrder: 50,
    canonicalIngredientId: "c-paprika",
    productName: "Badia Smoked Paprika",
    packageLabel: "2.5 oz jar",
    packageQty: 2.5,
    packageUnit: "oz",
    priceCents: 299,
    isPreferred: true,
  },
  {
    id: "si-chicken",
    aisleId: "a-meat",
    aisleName: "Meat",
    aisleSortOrder: 30,
    canonicalIngredientId: "c-chicken",
    productName: "Chicken Breast",
    packageLabel: "1.5 lb pack",
    packageQty: 1.5,
    packageUnit: "lb",
    priceCents: 499,
    isPreferred: true,
  },
];

describe("Unit conversions", () => {
  it("bridges volume teaspoons to mass ounces using gramsPerCup", () => {
    const res = convertQuantity(3, "tsp", "oz", {
      gramsPerCup: 110,
      category: "Spices",
    });
    expect(res.usedFallbackDensity).toBe(false);
    // 3 tsp = 1 tbsp = 1/16 cup -> ~6.875 g -> ~0.2425 oz
    expect(res.value).toBeCloseTo(0.2425, 2);
  });
});

describe("Minimum-Purchase Pricing Engine", () => {
  it("pools identical ingredients across meals before rounding to minimum package", () => {
    const result = calculateMealPlanPricing({
      meals: [
        {
          recipeId: "r1",
          recipeTitle: "Tuscan Chicken",
          baseServings: 4,
          ingredients: [
            {
              canonicalIngredientId: "c-cream",
              canonicalNameFallback: "heavy cream",
              rawText: "1 cup heavy cream",
              quantity: 1,
              unit: "cup",
            },
          ],
        },
        {
          recipeId: "r2",
          recipeTitle: "Mashed Potatoes",
          baseServings: 4,
          ingredients: [
            {
              canonicalIngredientId: "c-cream",
              canonicalNameFallback: "heavy cream",
              rawText: "0.5 cup heavy cream",
              quantity: 0.5,
              unit: "cup",
            },
          ],
        },
      ],
      canonicalIngredients: CANONICAL,
      storeItems: STORE_ITEMS,
      pantryItems: [],
    });

    expect(result.itemsToBuy).toHaveLength(1);
    expect(result.itemsToBuy[0].packagesToBuy).toBe(1);
    expect(result.estimatedCheckoutCents).toBe(349);
    // Consumed 1.5 cups out of 2-cup pint (0.75 * 349 = 262 cents)
    expect(result.amortizedTotalCents).toBe(262);
    expect(result.perServingAmortizedCents).toBe(Math.round(262 / 8));
  });

  it("handles exact package boundaries without floating-point over-rounding", () => {
    const result = calculateMealPlanPricing({
      meals: [
        {
          recipeId: "r1",
          recipeTitle: "Meal 1",
          baseServings: 4,
          ingredients: [
            {
              canonicalIngredientId: "c-cream",
              canonicalNameFallback: "heavy cream",
              rawText: "1 cup heavy cream",
              quantity: 1,
              unit: "cup",
            },
          ],
        },
        {
          recipeId: "r2",
          recipeTitle: "Meal 2",
          baseServings: 4,
          ingredients: [
            {
              canonicalIngredientId: "c-cream",
              canonicalNameFallback: "heavy cream",
              rawText: "1 cup heavy cream",
              quantity: 1,
              unit: "cup",
            },
          ],
        },
      ],
      canonicalIngredients: CANONICAL,
      storeItems: STORE_ITEMS,
      pantryItems: [],
    });

    // 1 cup + 1 cup = 2 cups = exact 1 pint
    expect(result.itemsToBuy[0].packagesToBuy).toBe(1);
    expect(result.estimatedCheckoutCents).toBe(349);
  });

  it("charges full minimum jar when spice is Out of Stock and $0.00 when In Stock", () => {
    const meals = [
      {
        recipeId: "r1",
        recipeTitle: "Fajitas",
        baseServings: 4,
        ingredients: [
          {
            canonicalIngredientId: "c-paprika",
            canonicalNameFallback: "smoked paprika",
            rawText: "1 tsp smoked paprika",
            quantity: 1,
            unit: "tsp",
          },
        ],
      },
    ];

    const outOfStock = calculateMealPlanPricing({
      meals,
      canonicalIngredients: CANONICAL,
      storeItems: STORE_ITEMS,
      pantryItems: [],
    });
    expect(outOfStock.estimatedCheckoutCents).toBe(299);
    expect(outOfStock.itemsToBuy[0].packagesToBuy).toBe(1);

    const pantryInStock: PricingPantryItem[] = [
      { canonicalIngredientId: "c-paprika", status: "in_stock" },
    ];
    const inStock = calculateMealPlanPricing({
      meals,
      canonicalIngredients: CANONICAL,
      storeItems: STORE_ITEMS,
      pantryItems: pantryInStock,
    });
    expect(inStock.estimatedCheckoutCents).toBe(0);
    expect(inStock.itemsToBuy).toHaveLength(0);
    expect(inStock.pantryCoveredItems).toHaveLength(1);
    expect(inStock.amortizedTotalCents).toBeGreaterThan(0);
  });

  it("surfaces running_low items as $0.00 with prompt metadata and flags unpriced items", () => {
    const result = calculateMealPlanPricing({
      meals: [
        {
          recipeId: "r1",
          recipeTitle: "Test Meal",
          baseServings: 4,
          ingredients: [
            {
              canonicalIngredientId: "c-paprika",
              canonicalNameFallback: "smoked paprika",
              rawText: "1 tsp smoked paprika",
              quantity: 1,
              unit: "tsp",
            },
            {
              canonicalIngredientId: null,
              canonicalNameFallback: "toasted sesame seeds",
              rawText: "1 tbsp toasted sesame seeds",
              quantity: 1,
              unit: "tbsp",
            },
          ],
        },
      ],
      canonicalIngredients: CANONICAL,
      storeItems: STORE_ITEMS,
      pantryItems: [{ canonicalIngredientId: "c-paprika", status: "running_low" }],
    });

    expect(result.estimatedCheckoutCents).toBe(0);
    expect(result.runningLowItems).toHaveLength(1);
    expect(result.runningLowItems[0].estimatedRestockCents).toBe(299);
    expect(result.unpricedCount).toBe(1);
    expect(result.unpricedItems[0].canonicalName).toBe("toasted sesame seeds");
  });
});
