import { describe, expect, it } from "vitest";
import {
  computeNonDestructiveSyncDiff,
  type DesiredMealPlanShopItem,
  type ExistingShopItemSnapshot,
} from "@/lib/shopping/sync";

describe("Non-Destructive Shopping List Sync", () => {
  it("preserves manual items, pantry_low additions, and already checked items", () => {
    const existing: ExistingShopItemSnapshot[] = [
      {
        id: "manual-1",
        canonicalIngredientId: null,
        displayName: "Paper Towels",
        source: "manual",
        isChecked: 0,
        lineTotalCents: 749,
      },
      {
        id: "low-1",
        canonicalIngredientId: "c-paprika",
        displayName: "Smoked Paprika",
        source: "pantry_low",
        isChecked: 0,
        lineTotalCents: 299,
      },
      {
        id: "checked-1",
        canonicalIngredientId: "c-cream",
        displayName: "Heavy Whipping Cream",
        source: "meal_plan",
        isChecked: 1,
        lineTotalCents: 349,
      },
      {
        id: "stale-meal-1",
        canonicalIngredientId: "c-old",
        displayName: "Old Recipe Item",
        source: "meal_plan",
        isChecked: 0,
        lineTotalCents: 199,
      },
      {
        id: "update-meal-1",
        canonicalIngredientId: "c-chicken",
        displayName: "Chicken Breast",
        source: "meal_plan",
        isChecked: 0,
        lineTotalCents: 499,
      },
    ];

    const desired: DesiredMealPlanShopItem[] = [
      {
        canonicalIngredientId: "c-cream",
        storeItemId: "si-cream",
        aisleId: "a-dairy",
        displayName: "Heavy Whipping Cream",
        requiredQtySummary: "1.5 cup",
        packagesToBuy: 1,
        packageLabel: "1 pint carton",
        unitPriceCents: 349,
        lineTotalCents: 349,
        isUnpriced: 0,
      },
      {
        canonicalIngredientId: "c-chicken",
        storeItemId: "si-chicken",
        aisleId: "a-meat",
        displayName: "Chicken Breast",
        requiredQtySummary: "3 lb",
        packagesToBuy: 2,
        packageLabel: "1.5 lb pack",
        unitPriceCents: 499,
        lineTotalCents: 998,
        isUnpriced: 0,
      },
      {
        canonicalIngredientId: "c-garlic",
        storeItemId: "si-garlic",
        aisleId: "a-produce",
        displayName: "Garlic",
        requiredQtySummary: "4 clove",
        packagesToBuy: 1,
        packageLabel: "3 bulb sleeve",
        unitPriceCents: 179,
        lineTotalCents: 179,
        isUnpriced: 0,
      },
    ];

    const diff = computeNonDestructiveSyncDiff(existing, desired);

    expect(diff.preservedIds).toEqual(["manual-1", "low-1", "checked-1"]);
    expect(diff.toDeleteIds).toEqual(["stale-meal-1"]);
    expect(diff.toUpdate).toHaveLength(1);
    expect(diff.toUpdate[0].id).toBe("update-meal-1");
    expect(diff.toUpdate[0].data.packagesToBuy).toBe(2);
    expect(diff.toInsert).toHaveLength(1);
    expect(diff.toInsert[0].displayName).toBe("Garlic");
  });
});
