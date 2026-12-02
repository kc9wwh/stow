import {
  isFreeIngredient,
  matchCanonicalIngredient,
  type CanonicalMatchCandidate,
} from "@/lib/recipes/canonical-matcher";
import { convertQuantity, formatQty, normalizeUnit } from "./units";
import type {
  MealPlanPricingResult,
  PantryCoveredItem,
  PantryStatus,
  PricedPurchaseItem,
  PricingCanonicalIngredient,
  PricingMealInput,
  PricingPantryItem,
  PricingStoreItem,
  RunningLowPromptItem,
  UnpricedIngredientItem,
} from "./types";

const EPSILON = 1e-9;

interface PooledDemand {
  key: string;
  canonicalId: string | null;
  canonicalName: string;
  displayName: string;
  category: string;
  gramsPerCup?: number | null;
  gramsPerEach?: number | null;
  demands: Array<{ qty: number | null; unit: string; rawText: string }>;
  mealsUsing: Set<string>;
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function summarizeDemands(
  demands: Array<{ qty: number | null; unit: string; rawText: string }>,
  mealCount: number
): string {
  const byUnit = new Map<string, number>();
  const unquantified: string[] = [];

  for (const d of demands) {
    if (d.qty === null || !Number.isFinite(d.qty) || d.qty <= 0) {
      unquantified.push(d.rawText);
      continue;
    }
    const u = normalizeUnit(d.unit);
    byUnit.set(u, (byUnit.get(u) ?? 0) + d.qty);
  }

  const parts: string[] = [];
  for (const [unit, total] of byUnit.entries()) {
    parts.push(`${formatQty(total)} ${unit}`);
  }
  if (parts.length === 0 && unquantified.length > 0) {
    parts.push("as needed");
  }

  const base = parts.join(" + ");
  return mealCount > 1 ? `${base} across ${mealCount} meals` : base;
}

export function calculateMealPlanPricing(params: {
  meals: PricingMealInput[];
  canonicalIngredients: PricingCanonicalIngredient[];
  storeItems: PricingStoreItem[];
  pantryItems: PricingPantryItem[];
}): MealPlanPricingResult {
  const { meals, canonicalIngredients, storeItems, pantryItems } = params;

  const canonicalById = new Map<string, PricingCanonicalIngredient>();
  const canonicalByAlias = new Map<string, PricingCanonicalIngredient>();

  for (const c of canonicalIngredients) {
    canonicalById.set(c.id, c);
    canonicalByAlias.set(normalizeName(c.canonicalName), c);
    canonicalByAlias.set(normalizeName(c.displayName), c);
    for (const alias of c.aliases ?? []) {
      canonicalByAlias.set(normalizeName(alias), c);
    }
  }

  const storeItemByCanonicalId = new Map<string, PricingStoreItem>();
  for (const item of storeItems) {
    const existing = storeItemByCanonicalId.get(item.canonicalIngredientId);
    if (!existing || (item.isPreferred && !existing.isPreferred)) {
      storeItemByCanonicalId.set(item.canonicalIngredientId, item);
    }
  }

  const matchCandidates: CanonicalMatchCandidate[] = canonicalIngredients.map((c) => ({
    id: c.id,
    canonicalName: c.canonicalName,
    displayName: c.displayName,
    aliases: c.aliases ?? [],
    hasStoreItem: storeItemByCanonicalId.has(c.id),
  }));

  const pantryByCanonicalId = new Map<string, PantryStatus>();
  for (const p of pantryItems) {
    pantryByCanonicalId.set(p.canonicalIngredientId, p.status);
  }

  const pooledMap = new Map<string, PooledDemand>();
  let totalServings = 0;

  for (const meal of meals) {
    const baseServings = meal.baseServings > 0 ? meal.baseServings : 4;
    const effectiveServings =
      meal.servingsOverride && meal.servingsOverride > 0
        ? meal.servingsOverride
        : baseServings;
    const scale = effectiveServings / baseServings;
    totalServings += effectiveServings;

    for (const ing of meal.ingredients) {
      if (ing.isOptional) continue;
      if (isFreeIngredient(ing.canonicalNameFallback || ing.rawText)) continue;

      let matchedCanonical = ing.canonicalIngredientId
        ? canonicalById.get(ing.canonicalIngredientId) ?? null
        : null;

      // If missing OR linked to an unpriced shadow canonical row, try smart matcher against priced store catalog
      if (!matchedCanonical || !storeItemByCanonicalId.has(matchedCanonical.id)) {
        const smart = matchCanonicalIngredient(
          ing.canonicalNameFallback || ing.rawText,
          matchCandidates
        );
        if (smart && (!matchedCanonical || smart.hasStoreItem)) {
          matchedCanonical = canonicalById.get(smart.id) ?? matchedCanonical;
        } else if (!matchedCanonical) {
          const normFallback = normalizeName(ing.canonicalNameFallback);
          matchedCanonical = canonicalByAlias.get(normFallback) ?? null;
        }
      }

      const key = matchedCanonical
        ? `cid:${matchedCanonical.id}`
        : `name:${normalizeName(ing.canonicalNameFallback || ing.rawText)}`;

      let bucket = pooledMap.get(key);
      if (!bucket) {
        bucket = {
          key,
          canonicalId: matchedCanonical?.id ?? null,
          canonicalName:
            matchedCanonical?.canonicalName ??
            normalizeName(ing.canonicalNameFallback || ing.rawText),
          displayName:
            matchedCanonical?.displayName ??
            (ing.canonicalNameFallback || ing.rawText),
          category: matchedCanonical?.category ?? "Other",
          gramsPerCup: matchedCanonical?.gramsPerCup ?? null,
          gramsPerEach: matchedCanonical?.gramsPerEach ?? null,
          demands: [],
          mealsUsing: new Set<string>(),
        };
        pooledMap.set(key, bucket);
      }

      const scaledQty =
        ing.quantity !== null && ing.quantity !== undefined && Number.isFinite(ing.quantity)
          ? ing.quantity * scale
          : null;

      bucket.demands.push({
        qty: scaledQty,
        unit: normalizeUnit(ing.unit),
        rawText: ing.rawText,
      });
      bucket.mealsUsing.add(meal.recipeTitle);
    }
  }

  const itemsToBuy: PricedPurchaseItem[] = [];
  const pantryCoveredItems: PantryCoveredItem[] = [];
  const runningLowItems: RunningLowPromptItem[] = [];
  const unpricedItems: UnpricedIngredientItem[] = [];

  let estimatedCheckoutCents = 0;
  let amortizedTotalCents = 0;

  for (const bucket of pooledMap.values()) {
    const mealsUsing = Array.from(bucket.mealsUsing);
    const requiredQtySummary = summarizeDemands(bucket.demands, mealsUsing.length);
    const storeItem = bucket.canonicalId
      ? storeItemByCanonicalId.get(bucket.canonicalId) ?? null
      : null;

    const pantryStatus: PantryStatus = bucket.canonicalId
      ? pantryByCanonicalId.get(bucket.canonicalId) ?? "out_of_stock"
      : "out_of_stock";

    // Sum total demand converted into storeItem.packageUnit (when storeItem exists)
    let neededInPkgUnit = 0;
    let conversionSucceeded = true;
    let usedFallbackDensity = false;

    if (storeItem) {
      let anyQuantified = false;
      for (const d of bucket.demands) {
        if (d.qty === null || !Number.isFinite(d.qty) || d.qty <= 0) {
          continue;
        }
        anyQuantified = true;
        const converted = convertQuantity(d.qty, d.unit, storeItem.packageUnit, {
          gramsPerCup: bucket.gramsPerCup,
          gramsPerEach: bucket.gramsPerEach,
          category: bucket.category,
        });
        if (converted.value === null) {
          conversionSucceeded = false;
        } else {
          neededInPkgUnit += converted.value;
          if (converted.usedFallbackDensity) {
            usedFallbackDensity = true;
          }
        }
      }

      if (!anyQuantified) {
        // E.g., "salt to taste"
        neededInPkgUnit = storeItem.packageQty * 0.05;
        conversionSucceeded = false;
      }
    }

    const amortizedCents = storeItem
      ? conversionSucceeded
        ? Math.round((neededInPkgUnit / storeItem.packageQty) * storeItem.priceCents)
        : Math.round(storeItem.priceCents * 0.15)
      : 0;

    amortizedTotalCents += amortizedCents;

    if (pantryStatus === "in_stock" && bucket.canonicalId) {
      pantryCoveredItems.push({
        canonicalIngredientId: bucket.canonicalId,
        canonicalName: bucket.canonicalName,
        displayName: bucket.displayName,
        status: "in_stock",
        requiredQtySummary,
        amortizedCents,
        mealsUsing,
      });
      continue;
    }

    if (pantryStatus === "running_low" && bucket.canonicalId) {
      runningLowItems.push({
        canonicalIngredientId: bucket.canonicalId,
        canonicalName: bucket.canonicalName,
        displayName: bucket.displayName,
        requiredQtySummary,
        storeItemId: storeItem?.id ?? null,
        aisleId: storeItem?.aisleId ?? null,
        packageLabel: storeItem?.packageLabel ?? null,
        estimatedRestockCents: storeItem ? storeItem.priceCents : null,
        mealsUsing,
      });
      continue;
    }

    // out_of_stock
    if (!storeItem || !bucket.canonicalId) {
      unpricedItems.push({
        canonicalIngredientId: bucket.canonicalId,
        canonicalName: bucket.canonicalName,
        displayName: bucket.displayName,
        requiredQtySummary,
        mealsUsing,
      });
      continue;
    }

    const packagesToBuy = conversionSucceeded
      ? Math.max(1, Math.ceil(neededInPkgUnit / storeItem.packageQty - EPSILON))
      : 1;

    const lineTotalCents = packagesToBuy * storeItem.priceCents;
    estimatedCheckoutCents += lineTotalCents;

    itemsToBuy.push({
      canonicalIngredientId: bucket.canonicalId,
      canonicalName: bucket.canonicalName,
      displayName: bucket.displayName,
      storeItemId: storeItem.id,
      aisleId: storeItem.aisleId,
      aisleName: storeItem.aisleName ?? "General",
      aisleNumber: storeItem.aisleNumber ?? null,
      aisleSortOrder: storeItem.aisleSortOrder ?? 999,
      productName: storeItem.productName,
      packageLabel: storeItem.packageLabel,
      packageQty: storeItem.packageQty,
      packageUnit: storeItem.packageUnit,
      unitPriceCents: storeItem.priceCents,
      packagesToBuy,
      lineTotalCents,
      requiredQtySummary,
      usedFallbackDensity,
      mealsUsing,
    });
  }

  itemsToBuy.sort((a, b) => {
    if (a.aisleSortOrder !== b.aisleSortOrder) {
      return a.aisleSortOrder - b.aisleSortOrder;
    }
    return a.displayName.localeCompare(b.displayName);
  });

  const perServingAmortizedCents =
    totalServings > 0 ? Math.round(amortizedTotalCents / totalServings) : 0;

  return {
    estimatedCheckoutCents,
    amortizedTotalCents,
    perServingAmortizedCents,
    totalServings,
    unpricedCount: unpricedItems.length,
    itemsToBuy,
    pantryCoveredItems,
    runningLowItems,
    unpricedItems,
  };
}
