import { describe, expect, it } from "vitest";
import { calculateMealPlanPricing } from "@/lib/pricing/engine";
import {
  isFreeIngredient,
  matchCanonicalIngredient,
  type CanonicalMatchCandidate,
} from "@/lib/recipes/canonical-matcher";
import { parseIngredientLine } from "@/lib/recipes/ingredient-parser";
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
});
