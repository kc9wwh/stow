import crypto from "node:crypto";
import { and, asc, desc, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import {
  aisles,
  canonicalIngredients,
  mealPlanEntries,
  mealPlans,
  pantryItems,
  recipeIngredients,
  recipes,
  shoppingListItems,
  shoppingLists,
  storeItems,
} from "@/db/schema";
import { getWeekStartIso } from "@/lib/format";
import { calculateMealPlanPricing } from "@/lib/pricing/engine";
import type { PricingMealInput } from "@/lib/pricing/types";
import { getWeekStartDaySetting } from "@/lib/settings/week-start";

export interface ExistingShopItemSnapshot {
  id: string;
  canonicalIngredientId: string | null;
  displayName: string;
  source: "meal_plan" | "pantry_low" | "manual";
  isChecked: number;
  isDismissed?: number;
  lineTotalCents: number;
}

export interface DesiredMealPlanShopItem {
  canonicalIngredientId: string | null;
  storeItemId: string | null;
  aisleId: string | null;
  displayName: string;
  requiredQtySummary: string;
  packagesToBuy: number;
  packageLabel: string;
  unitPriceCents: number;
  lineTotalCents: number;
  isUnpriced: number;
}

export interface SyncDiffResult {
  toInsert: DesiredMealPlanShopItem[];
  toUpdate: Array<{ id: string; data: DesiredMealPlanShopItem }>;
  toDeleteIds: string[];
  preservedIds: string[];
}

function normalizeKey(canonicalId: string | null, displayName: string): string {
  return canonicalId ? `cid:${canonicalId}` : `name:${displayName.trim().toLowerCase()}`;
}

/**
 * Pure non-destructive diff:
 * - Never deletes or overwrites `manual` or `pantry_low` items.
 * - Never deletes or overwrites items already marked `isChecked === 1`.
 * - Never deletes or re-inserts dismissed `meal_plan` items (`isDismissed === 1`),
 *   preserving them as tombstones across syncs.
 * - Updates existing unchecked `meal_plan` items in-place, inserts new ones,
 *   and removes only unchecked `meal_plan` items no longer required.
 */
export function computeNonDestructiveSyncDiff(
  existingItems: ExistingShopItemSnapshot[],
  desiredItems: DesiredMealPlanShopItem[]
): SyncDiffResult {
  const preservedIds: string[] = [];
  const coveredKeys = new Set<string>();
  const uncheckedMealPlanByKey = new Map<string, ExistingShopItemSnapshot>();
  const duplicateUncheckedIds: string[] = [];

  for (const item of existingItems) {
    const key = normalizeKey(item.canonicalIngredientId, item.displayName);

    if (item.source !== "meal_plan" || item.isChecked === 1 || item.isDismissed === 1) {
      preservedIds.push(item.id);
      coveredKeys.add(key);
      continue;
    }

    if (uncheckedMealPlanByKey.has(key)) {
      duplicateUncheckedIds.push(item.id);
    } else {
      uncheckedMealPlanByKey.set(key, item);
    }
  }

  const toInsert: DesiredMealPlanShopItem[] = [];
  const toUpdate: Array<{ id: string; data: DesiredMealPlanShopItem }> = [];
  const matchedExistingIds = new Set<string>();

  for (const desired of desiredItems) {
    const key = normalizeKey(desired.canonicalIngredientId, desired.displayName);

    // If a checked item, manual item, or pantry_low item already covers this key, leave it intact
    if (coveredKeys.has(key)) {
      continue;
    }

    const existing = uncheckedMealPlanByKey.get(key);
    if (existing) {
      matchedExistingIds.add(existing.id);
      toUpdate.push({ id: existing.id, data: desired });
    } else {
      toInsert.push(desired);
    }
  }

  const toDeleteIds = [...duplicateUncheckedIds];
  for (const existing of uncheckedMealPlanByKey.values()) {
    if (!matchedExistingIds.has(existing.id)) {
      toDeleteIds.push(existing.id);
    }
  }

  return { toInsert, toUpdate, toDeleteIds, preservedIds };
}

export function loadMealInputsForPlan(
  db: BetterSQLite3Database<typeof schema>,
  mealPlanId: string
): PricingMealInput[] {
  const entries = db
    .select({
      entry: mealPlanEntries,
      recipe: recipes,
    })
    .from(mealPlanEntries)
    .innerJoin(recipes, eq(mealPlanEntries.recipeId, recipes.id))
    .where(eq(mealPlanEntries.mealPlanId, mealPlanId))
    .orderBy(asc(mealPlanEntries.dayOfWeek), asc(mealPlanEntries.sortOrder))
    .all();

  return entries.map(({ entry, recipe }) => {
    const ings = db
      .select()
      .from(recipeIngredients)
      .where(eq(recipeIngredients.recipeId, recipe.id))
      .orderBy(asc(recipeIngredients.sortOrder))
      .all();

    return {
      recipeId: recipe.id,
      recipeTitle: recipe.title,
      baseServings: recipe.servings,
      servingsOverride: entry.servingsOverride,
      ingredients: ings.map((i) => ({
        canonicalIngredientId: i.canonicalIngredientId,
        canonicalNameFallback: i.canonicalNameFallback,
        rawText: i.rawText,
        quantity: i.quantity,
        unit: i.unit,
        isOptional: i.isOptional === 1,
      })),
    };
  });
}

export function calculatePlanPricingFromDb(
  db: BetterSQLite3Database<typeof schema>,
  mealPlanId: string,
  storeId: string
) {
  const meals = loadMealInputsForPlan(db, mealPlanId);
  const allCanonical = db.select().from(canonicalIngredients).all();
  const storeAisles = db.select().from(aisles).where(eq(aisles.storeId, storeId)).all();
  const aisleMap = new Map(storeAisles.map((a) => [a.id, a]));
  const items = db.select().from(storeItems).where(eq(storeItems.storeId, storeId)).all();
  const pantry = db.select().from(pantryItems).all();

  return calculateMealPlanPricing({
    meals,
    canonicalIngredients: allCanonical.map((c) => ({
      id: c.id,
      canonicalName: c.canonicalName,
      displayName: c.displayName,
      category: c.category,
      gramsPerCup: c.gramsPerCup,
      gramsPerEach: c.gramsPerEach,
      aliases: (() => {
        try {
          return JSON.parse(c.aliasesJson);
        } catch {
          return [];
        }
      })(),
    })),
    storeItems: items.map((s) => {
      const a = aisleMap.get(s.aisleId);
      return {
        id: s.id,
        aisleId: s.aisleId,
        aisleName: a?.name,
        aisleNumber: a?.aisleNumber,
        aisleSortOrder: a?.sortOrder,
        canonicalIngredientId: s.canonicalIngredientId,
        productName: s.productName,
        packageLabel: s.packageLabel,
        packageQty: s.packageQty,
        packageUnit: s.packageUnit,
        priceCents: s.priceCents,
        isPreferred: s.isPreferred === 1,
      };
    }),
    pantryItems: pantry.map((p) => ({
      canonicalIngredientId: p.canonicalIngredientId,
      status: p.status,
    })),
  });
}

export function recomputeShoppingListTotal(
  db: BetterSQLite3Database<typeof schema>,
  shoppingListId: string
): number {
  const items = db
    .select()
    .from(shoppingListItems)
    .where(
      and(
        eq(shoppingListItems.shoppingListId, shoppingListId),
        eq(shoppingListItems.isDismissed, 0)
      )
    )
    .all();

  const total = items.reduce((sum, item) => sum + item.lineTotalCents, 0);
  const now = new Date().toISOString();
  db.update(shoppingLists)
    .set({ estimatedCheckoutCents: total, updatedAt: now })
    .where(eq(shoppingLists.id, shoppingListId))
    .run();

  return total;
}

export function syncShoppingListFromPlan(
  db: BetterSQLite3Database<typeof schema>,
  mealPlanId: string,
  storeId: string
): { shoppingListId: string; estimatedCheckoutCents: number } {
  const pricing = calculatePlanPricingFromDb(db, mealPlanId, storeId);
  const now = new Date().toISOString();

  return db.transaction((tx) => {
    let activeList = tx
      .select()
      .from(shoppingLists)
      .where(and(eq(shoppingLists.storeId, storeId), eq(shoppingLists.status, "active")))
      .orderBy(desc(shoppingLists.updatedAt))
      .limit(1)
      .get();

    if (!activeList) {
      const newId = crypto.randomUUID();
      tx.insert(shoppingLists)
        .values({
          id: newId,
          mealPlanId,
          storeId,
          status: "active",
          estimatedCheckoutCents: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      activeList = tx
        .select()
        .from(shoppingLists)
        .where(eq(shoppingLists.id, newId))
        .get()!;
    } else if (activeList.mealPlanId !== mealPlanId) {
      tx.update(shoppingLists)
        .set({ mealPlanId, updatedAt: now })
        .where(eq(shoppingLists.id, activeList.id))
        .run();
    }

    const existing = tx
      .select()
      .from(shoppingListItems)
      .where(eq(shoppingListItems.shoppingListId, activeList.id))
      .all();

    const desired: DesiredMealPlanShopItem[] = [
      ...pricing.itemsToBuy.map((item) => ({
        canonicalIngredientId: item.canonicalIngredientId,
        storeItemId: item.storeItemId,
        aisleId: item.aisleId,
        displayName: item.displayName,
        requiredQtySummary: item.requiredQtySummary,
        packagesToBuy: item.packagesToBuy,
        packageLabel: item.packageLabel,
        unitPriceCents: item.unitPriceCents,
        lineTotalCents: item.lineTotalCents,
        isUnpriced: 0,
      })),
      ...pricing.unpricedItems.map((u) => ({
        canonicalIngredientId: u.canonicalIngredientId,
        storeItemId: null,
        aisleId: null,
        displayName: u.displayName,
        requiredQtySummary: u.requiredQtySummary,
        packagesToBuy: 1,
        packageLabel: "Unpriced (tap to add)",
        unitPriceCents: 0,
        lineTotalCents: 0,
        isUnpriced: 1,
      })),
    ];

    const diff = computeNonDestructiveSyncDiff(
      existing.map((e) => ({
        id: e.id,
        canonicalIngredientId: e.canonicalIngredientId,
        displayName: e.displayName,
        source: e.source,
        isChecked: e.isChecked,
        isDismissed: e.isDismissed,
        lineTotalCents: e.lineTotalCents,
      })),
      desired
    );

    for (const delId of diff.toDeleteIds) {
      tx.delete(shoppingListItems).where(eq(shoppingListItems.id, delId)).run();
    }

    for (const upd of diff.toUpdate) {
      tx.update(shoppingListItems)
        .set({
          canonicalIngredientId: upd.data.canonicalIngredientId,
          storeItemId: upd.data.storeItemId,
          aisleId: upd.data.aisleId,
          displayName: upd.data.displayName,
          requiredQtySummary: upd.data.requiredQtySummary,
          packagesToBuy: upd.data.packagesToBuy,
          packageLabel: upd.data.packageLabel,
          unitPriceCents: upd.data.unitPriceCents,
          lineTotalCents: upd.data.lineTotalCents,
          isUnpriced: upd.data.isUnpriced,
          updatedAt: now,
        })
        .where(eq(shoppingListItems.id, upd.id))
        .run();
    }

    for (const ins of diff.toInsert) {
      tx.insert(shoppingListItems)
        .values({
          id: crypto.randomUUID(),
          shoppingListId: activeList.id,
          canonicalIngredientId: ins.canonicalIngredientId,
          storeItemId: ins.storeItemId,
          aisleId: ins.aisleId,
          displayName: ins.displayName,
          requiredQtySummary: ins.requiredQtySummary,
          packagesToBuy: ins.packagesToBuy,
          packageLabel: ins.packageLabel,
          unitPriceCents: ins.unitPriceCents,
          lineTotalCents: ins.lineTotalCents,
          source: "meal_plan",
          isUnpriced: ins.isUnpriced,
          isChecked: 0,
          updatedAt: now,
        })
        .run();
    }

    const updatedItems = tx
      .select()
      .from(shoppingListItems)
      .where(
        and(
          eq(shoppingListItems.shoppingListId, activeList.id),
          eq(shoppingListItems.isDismissed, 0)
        )
      )
      .all();

    const total = updatedItems.reduce((sum, item) => sum + item.lineTotalCents, 0);
    tx.update(shoppingLists)
      .set({ estimatedCheckoutCents: total, updatedAt: now })
      .where(eq(shoppingLists.id, activeList.id))
      .run();

    return {
      shoppingListId: activeList.id,
      estimatedCheckoutCents: total,
    };
  });
}

/**
 * Returns the active shopping list for `storeId`, or creates a new one if none exists.
 * Only auto-syncs an active meal plan on initial creation if that plan has entries AND
 * has never been synced to a shopping list for this store (preventing completed lists
 * from unexpectedly recreating and re-syncing the same plan).
 */
export function getOrCreateActiveShoppingList(
  db: BetterSQLite3Database<typeof schema>,
  storeId: string
) {
  const existing = db
    .select()
    .from(shoppingLists)
    .where(and(eq(shoppingLists.storeId, storeId), eq(shoppingLists.status, "active")))
    .orderBy(desc(shoppingLists.updatedAt))
    .limit(1)
    .get();

  if (existing) {
    return existing;
  }

  const created = db.transaction((tx) => {
    const raced = tx
      .select()
      .from(shoppingLists)
      .where(and(eq(shoppingLists.storeId, storeId), eq(shoppingLists.status, "active")))
      .orderBy(desc(shoppingLists.updatedAt))
      .limit(1)
      .get();

    if (raced) {
      return { list: raced, autoSyncMealPlanId: null as string | null };
    }

    const now = new Date().toISOString();
    const activePlans = tx
      .select()
      .from(mealPlans)
      .where(eq(mealPlans.status, "active"))
      .orderBy(desc(mealPlans.weekStartDate))
      .all();

    let currentPlan: (typeof activePlans)[number] | null = null;
    let planHasEntries = false;

    for (const plan of activePlans) {
      const hasEntry = tx
        .select({ id: mealPlanEntries.id })
        .from(mealPlanEntries)
        .where(eq(mealPlanEntries.mealPlanId, plan.id))
        .limit(1)
        .get();
      if (hasEntry) {
        currentPlan = plan;
        planHasEntries = true;
        break;
      }
    }

    if (!currentPlan && activePlans.length > 0) {
      currentPlan = activePlans[0];
      planHasEntries = false;
    }

    const priorListForPlan = currentPlan
      ? tx
          .select({ id: shoppingLists.id })
          .from(shoppingLists)
          .where(
            and(
              eq(shoppingLists.storeId, storeId),
              eq(shoppingLists.mealPlanId, currentPlan.id)
            )
          )
          .limit(1)
          .get()
      : undefined;

    const id = crypto.randomUUID();
    tx.insert(shoppingLists)
      .values({
        id,
        mealPlanId: currentPlan?.id ?? null,
        storeId,
        status: "active",
        estimatedCheckoutCents: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const insertedList = tx
      .select()
      .from(shoppingLists)
      .where(eq(shoppingLists.id, id))
      .get()!;

    const autoSyncMealPlanId =
      currentPlan && planHasEntries && !priorListForPlan ? currentPlan.id : null;

    return { list: insertedList, autoSyncMealPlanId };
  });

  if (created.autoSyncMealPlanId) {
    syncShoppingListFromPlan(db, created.autoSyncMealPlanId, storeId);
    return db
      .select()
      .from(shoppingLists)
      .where(eq(shoppingLists.id, created.list.id))
      .get()!;
  }

  return created.list;
}

/**
 * Resolves which meal plan to sync for `/api/shopping-list`:
 * uses an explicit `mealPlanId` when provided, otherwise prefers the current
 * calendar week's plan (matching configured `week_start_day`), falling back to
 * the latest active plan with entries or the active shopping list's linked plan.
 */
export function resolveSyncMealPlanId(
  db: BetterSQLite3Database<typeof schema>,
  storeId: string,
  explicitMealPlanId?: string | null
): string | null {
  if (explicitMealPlanId) {
    return explicitMealPlanId;
  }

  const weekStartDay = getWeekStartDaySetting(db);
  const weekStartDate = getWeekStartIso(weekStartDay, 0);
  const currentWeekPlan = db
    .select({ id: mealPlans.id })
    .from(mealPlans)
    .where(eq(mealPlans.weekStartDate, weekStartDate))
    .get();

  if (currentWeekPlan) {
    return currentWeekPlan.id;
  }

  const activePlans = db
    .select({ id: mealPlans.id })
    .from(mealPlans)
    .where(eq(mealPlans.status, "active"))
    .orderBy(desc(mealPlans.weekStartDate))
    .all();

  for (const plan of activePlans) {
    const hasEntry = db
      .select({ id: mealPlanEntries.id })
      .from(mealPlanEntries)
      .where(eq(mealPlanEntries.mealPlanId, plan.id))
      .limit(1)
      .get();
    if (hasEntry) {
      return plan.id;
    }
  }

  return getOrCreateActiveShoppingList(db, storeId).mealPlanId;
}
