import {
  isFreeIngredient,
  matchCanonicalIngredient,
  matchPantryCanonicalByName,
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
  sourceCanonicalIds: Set<string>;
  sourceNames: Set<string>;
}

const PANTRY_STATUS_RANK: Record<PantryStatus, number> = {
  out_of_stock: 0,
  running_low: 1,
  in_stock: 2,
};

function higherPantryStatus(a: PantryStatus, b: PantryStatus): PantryStatus {
  return PANTRY_STATUS_RANK[a] >= PANTRY_STATUS_RANK[b] ? a : b;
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

  const directPantryByCanonicalId = new Map<string, PantryStatus>();
  for (const p of pantryItems) {
    const prev = directPantryByCanonicalId.get(p.canonicalIngredientId);
    directPantryByCanonicalId.set(
      p.canonicalIngredientId,
      prev ? higherPantryStatus(prev, p.status) : p.status
    );
  }

  // Propagate stocked unpriced shadow pantry rows onto matching priced store canonical IDs
  const effectivePantryByCanonicalId = new Map<string, PantryStatus>(directPantryByCanonicalId);
  for (const [canonicalId, status] of directPantryByCanonicalId.entries()) {
    if (status === "out_of_stock" || storeItemByCanonicalId.has(canonicalId)) {
      continue;
    }
    const shadow = canonicalById.get(canonicalId);
    if (!shadow) continue;

    const smart =
      matchCanonicalIngredient(shadow.canonicalName, matchCandidates) ??
      matchCanonicalIngredient(shadow.displayName, matchCandidates);
    if (smart && smart.hasStoreItem && smart.id !== canonicalId) {
      const prev = effectivePantryByCanonicalId.get(smart.id);
      effectivePantryByCanonicalId.set(
        smart.id,
        prev ? higherPantryStatus(prev, status) : status
      );
    }
  }

  // Precompute stocked pantry candidates for high-precision name fallback
  const stockedPantryEntries: Array<{
    candidate: CanonicalMatchCandidate;
    status: PantryStatus;
  }> = [];
  for (const [canonicalId, status] of directPantryByCanonicalId.entries()) {
    if (status !== "in_stock" && status !== "running_low") continue;
    const canonical = canonicalById.get(canonicalId);
    if (!canonical) continue;
    stockedPantryEntries.push({
      candidate: {
        id: canonical.id,
        canonicalName: canonical.canonicalName,
        displayName: canonical.displayName,
        aliases: canonical.aliases ?? [],
        hasStoreItem: storeItemByCanonicalId.has(canonical.id),
      },
      status,
    });
  }
  stockedPantryEntries.sort((a, b) => {
    const rankDiff = PANTRY_STATUS_RANK[b.status] - PANTRY_STATUS_RANK[a.status];
    if (rankDiff !== 0) return rankDiff;
    return Number(Boolean(b.candidate.hasStoreItem)) - Number(Boolean(a.candidate.hasStoreItem));
  });
  const stockedPantryCandidates = stockedPantryEntries.map((entry) => entry.candidate);
  const stockedPantryStatusById = new Map(
    stockedPantryEntries.map((entry) => [entry.candidate.id, entry.status])
  );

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

      const originalCanonicalId = ing.canonicalIngredientId ?? null;
      let matchedCanonical = originalCanonicalId
        ? canonicalById.get(originalCanonicalId) ?? null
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
          sourceCanonicalIds: new Set<string>(),
          sourceNames: new Set<string>(),
        };
        pooledMap.set(key, bucket);
      }

      if (originalCanonicalId) {
        bucket.sourceCanonicalIds.add(originalCanonicalId);
      }
      if (matchedCanonical?.id) {
        bucket.sourceCanonicalIds.add(matchedCanonical.id);
      }
      const sourceName = (ing.canonicalNameFallback || ing.rawText).trim();
      if (sourceName) {
        bucket.sourceNames.add(sourceName);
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

    let pantryStatus: PantryStatus = "out_of_stock";
    let matchedPantryCanonicalId: string | null = null;

    for (const cid of bucket.sourceCanonicalIds) {
      const candidateStatus = effectivePantryByCanonicalId.get(cid);
      if (
        candidateStatus &&
        candidateStatus !== "out_of_stock" &&
        PANTRY_STATUS_RANK[candidateStatus] > PANTRY_STATUS_RANK[pantryStatus]
      ) {
        pantryStatus = candidateStatus;
        matchedPantryCanonicalId = bucket.canonicalId ?? cid;
      }
    }

    if (pantryStatus === "out_of_stock") {
      const explicitlyOutOfStock = Boolean(
        bucket.canonicalId && directPantryByCanonicalId.get(bucket.canonicalId) === "out_of_stock"
      );
      if (!explicitlyOutOfStock && stockedPantryCandidates.length > 0) {
        const bucketCanonical = bucket.canonicalId ? canonicalById.get(bucket.canonicalId) : null;
        const queryNames = [
          bucket.canonicalName,
          bucket.displayName,
          ...(bucketCanonical?.aliases ?? []),
          ...bucket.sourceNames,
        ];
        const fallback = matchPantryCanonicalByName(queryNames, stockedPantryCandidates);
        if (fallback) {
          pantryStatus = stockedPantryStatusById.get(fallback.id) ?? "out_of_stock";
          matchedPantryCanonicalId = bucket.canonicalId ?? fallback.id;
        }
      }
    }

    const resolvedCanonicalId = bucket.canonicalId ?? matchedPantryCanonicalId;
    const effectiveStoreItem =
      storeItem ??
      (resolvedCanonicalId ? storeItemByCanonicalId.get(resolvedCanonicalId) ?? null : null);

    // Sum total demand converted into storeItem.packageUnit (when storeItem exists)
    let neededInPkgUnit = 0;
    let conversionSucceeded = true;
    let usedFallbackDensity = false;

    if (effectiveStoreItem) {
      let anyQuantified = false;
      for (const d of bucket.demands) {
        if (d.qty === null || !Number.isFinite(d.qty) || d.qty <= 0) {
          continue;
        }
        anyQuantified = true;
        const converted = convertQuantity(d.qty, d.unit, effectiveStoreItem.packageUnit, {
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
        neededInPkgUnit = effectiveStoreItem.packageQty * 0.05;
        conversionSucceeded = false;
      }
    }

    const amortizedCents = effectiveStoreItem
      ? conversionSucceeded
        ? Math.round(
            (neededInPkgUnit / effectiveStoreItem.packageQty) * effectiveStoreItem.priceCents
          )
        : Math.round(effectiveStoreItem.priceCents * 0.15)
      : 0;

    amortizedTotalCents += amortizedCents;

    if (pantryStatus === "in_stock" && resolvedCanonicalId) {
      pantryCoveredItems.push({
        canonicalIngredientId: resolvedCanonicalId,
        canonicalName: bucket.canonicalName,
        displayName: bucket.displayName,
        status: "in_stock",
        requiredQtySummary,
        amortizedCents,
        mealsUsing,
      });
      continue;
    }

    if (pantryStatus === "running_low" && resolvedCanonicalId) {
      runningLowItems.push({
        canonicalIngredientId: resolvedCanonicalId,
        canonicalName: bucket.canonicalName,
        displayName: bucket.displayName,
        requiredQtySummary,
        storeItemId: effectiveStoreItem?.id ?? null,
        aisleId: effectiveStoreItem?.aisleId ?? null,
        packageLabel: effectiveStoreItem?.packageLabel ?? null,
        estimatedRestockCents: effectiveStoreItem ? effectiveStoreItem.priceCents : null,
        mealsUsing,
      });
      continue;
    }

    // out_of_stock
    if (!effectiveStoreItem || !resolvedCanonicalId) {
      unpricedItems.push({
        canonicalIngredientId: resolvedCanonicalId,
        canonicalName: bucket.canonicalName,
        displayName: bucket.displayName,
        requiredQtySummary,
        mealsUsing,
      });
      continue;
    }

    const packagesToBuy = conversionSucceeded
      ? Math.max(1, Math.ceil(neededInPkgUnit / effectiveStoreItem.packageQty - EPSILON))
      : 1;

    const lineTotalCents = packagesToBuy * effectiveStoreItem.priceCents;
    estimatedCheckoutCents += lineTotalCents;

    itemsToBuy.push({
      canonicalIngredientId: resolvedCanonicalId,
      canonicalName: bucket.canonicalName,
      displayName: bucket.displayName,
      storeItemId: effectiveStoreItem.id,
      aisleId: effectiveStoreItem.aisleId,
      aisleName: effectiveStoreItem.aisleName ?? "General",
      aisleNumber: effectiveStoreItem.aisleNumber ?? null,
      aisleSortOrder: effectiveStoreItem.aisleSortOrder ?? 999,
      productName: effectiveStoreItem.productName,
      packageLabel: effectiveStoreItem.packageLabel,
      packageQty: effectiveStoreItem.packageQty,
      packageUnit: effectiveStoreItem.packageUnit,
      unitPriceCents: effectiveStoreItem.priceCents,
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
