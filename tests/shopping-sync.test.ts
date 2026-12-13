import Database from "better-sqlite3";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { describe, expect, it } from "vitest";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { seedDatabaseIfEmpty } from "@/db/seed";
import { getWeekStartIso } from "@/lib/format";
import { setWeekStartDaySetting } from "@/lib/settings/week-start";
import {
  applyPendingMutationsToShopData,
  deserializePendingMutations,
  prunePendingMutationsForList,
  serializePendingMutations,
  type PendingShopMutation,
} from "@/lib/shopping/client-sync";
import {
  computeNonDestructiveSyncDiff,
  getOrCreateActiveShoppingList,
  recomputeShoppingListTotal,
  resolveSyncMealPlanId,
  syncShoppingListFromPlan,
  type DesiredMealPlanShopItem,
  type ExistingShopItemSnapshot,
} from "@/lib/shopping/sync";
import { getActiveStore } from "@/lib/stores/active";

function createTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });
  seedDatabaseIfEmpty(db);
  return { sqlite, db };
}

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

  it("preserves dismissed meal_plan items as tombstones and does not re-insert them", () => {
    const existing: ExistingShopItemSnapshot[] = [
      {
        id: "dismissed-garlic",
        canonicalIngredientId: "c-garlic",
        displayName: "Garlic",
        source: "meal_plan",
        isChecked: 0,
        isDismissed: 1,
        lineTotalCents: 179,
      },
      {
        id: "active-chicken",
        canonicalIngredientId: "c-chicken",
        displayName: "Chicken Breast",
        source: "meal_plan",
        isChecked: 0,
        isDismissed: 0,
        lineTotalCents: 499,
      },
    ];

    const desired: DesiredMealPlanShopItem[] = [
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
    ];

    const diff = computeNonDestructiveSyncDiff(existing, desired);

    expect(diff.preservedIds).toEqual(["dismissed-garlic"]);
    expect(diff.toInsert).toEqual([]);
    expect(diff.toDeleteIds).toEqual([]);
    expect(diff.toUpdate).toHaveLength(1);
    expect(diff.toUpdate[0].id).toBe("active-chicken");
  });
});

describe("Shopping List Lifecycle & DB Integration", () => {
  it("keeps soft-dismissed and checked items intact across subsequent syncs and excludes dismissed items from total", () => {
    const { db } = createTestDb();
    const store = getActiveStore(db);

    const list = getOrCreateActiveShoppingList(db, store.id);
    const itemsBefore = db
      .select()
      .from(schema.shoppingListItems)
      .where(eq(schema.shoppingListItems.shoppingListId, list.id))
      .all();

    expect(itemsBefore.length).toBeGreaterThanOrEqual(3);

    const toDismiss = itemsBefore[0];
    const toCheck = itemsBefore[1];
    const now = new Date().toISOString();

    db.update(schema.shoppingListItems)
      .set({ isDismissed: 1, dismissedAt: now, updatedAt: now })
      .where(eq(schema.shoppingListItems.id, toDismiss.id))
      .run();

    db.update(schema.shoppingListItems)
      .set({ isChecked: 1, checkedAt: now, updatedAt: now })
      .where(eq(schema.shoppingListItems.id, toCheck.id))
      .run();

    const expectedTotal = itemsBefore
      .filter((i) => i.id !== toDismiss.id)
      .reduce((sum, i) => sum + i.lineTotalCents, 0);

    const totalAfterMutation = recomputeShoppingListTotal(db, list.id);
    expect(totalAfterMutation).toBe(expectedTotal);

    // Explicitly re-sync the same meal plan
    const syncRes = syncShoppingListFromPlan(db, list.mealPlanId!, store.id);
    expect(syncRes.estimatedCheckoutCents).toBe(expectedTotal);

    const itemsAfterSync = db
      .select()
      .from(schema.shoppingListItems)
      .where(eq(schema.shoppingListItems.shoppingListId, list.id))
      .all();

    const activeItemsAfterSync = itemsAfterSync.filter((i) => i.isDismissed === 0);
    expect(activeItemsAfterSync.some((i) => i.id === toDismiss.id)).toBe(false);
    expect(
      activeItemsAfterSync.filter(
        (i) => i.displayName.toLowerCase() === toDismiss.displayName.toLowerCase()
      )
    ).toHaveLength(0);

    const checkedRow = activeItemsAfterSync.find((i) => i.id === toCheck.id);
    expect(checkedRow?.isChecked).toBe(1);
  });

  it("does not auto-sync an already-completed meal plan when creating a new active list", () => {
    const { db } = createTestDb();
    const store = getActiveStore(db);

    const firstList = getOrCreateActiveShoppingList(db, store.id);
    const firstItems = db
      .select()
      .from(schema.shoppingListItems)
      .where(eq(schema.shoppingListItems.shoppingListId, firstList.id))
      .all();
    expect(firstItems.length).toBeGreaterThan(0);

    // Calling again returns the same active list without duplicating or resetting
    const secondCall = getOrCreateActiveShoppingList(db, store.id);
    expect(secondCall.id).toBe(firstList.id);

    // Mark the list completed (as ReceiptScannerModal / POST /api/trips does)
    db.update(schema.shoppingLists)
      .set({ status: "completed", updatedAt: new Date().toISOString() })
      .where(eq(schema.shoppingLists.id, firstList.id))
      .run();

    // Next GET /api/shopping-list poll creates a fresh empty active list instead of re-syncing
    const nextActiveList = getOrCreateActiveShoppingList(db, store.id);
    expect(nextActiveList.id).not.toBe(firstList.id);
    expect(nextActiveList.status).toBe("active");
    expect(nextActiveList.estimatedCheckoutCents).toBe(0);

    const nextListItems = db
      .select()
      .from(schema.shoppingListItems)
      .where(
        and(
          eq(schema.shoppingListItems.shoppingListId, nextActiveList.id),
          eq(schema.shoppingListItems.isDismissed, 0)
        )
      )
      .all();
    expect(nextListItems).toHaveLength(0);
  });

  it("upgrades a legacy shopping_list_items table missing is_dismissed and dismissed_at", () => {
    const sqlite = new Database(":memory:");
    sqlite.pragma("foreign_keys = ON");
    sqlite.exec(`
      CREATE TABLE stores (
        id TEXT PRIMARY KEY NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        location TEXT NOT NULL,
        address TEXT,
        currency TEXT NOT NULL DEFAULT 'USD',
        schema_version TEXT NOT NULL DEFAULT '1.0.0',
        source_template TEXT,
        is_primary INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE shopping_lists (
        id TEXT PRIMARY KEY NOT NULL,
        meal_plan_id TEXT,
        store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'active',
        estimated_checkout_cents INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE shopping_list_items (
        id TEXT PRIMARY KEY NOT NULL,
        shopping_list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
        canonical_ingredient_id TEXT,
        store_item_id TEXT,
        aisle_id TEXT,
        display_name TEXT NOT NULL,
        required_qty_summary TEXT NOT NULL DEFAULT '',
        packages_to_buy INTEGER NOT NULL DEFAULT 1,
        package_label TEXT NOT NULL DEFAULT '1 unit',
        unit_price_cents INTEGER NOT NULL DEFAULT 0,
        line_total_cents INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'meal_plan',
        is_unpriced INTEGER NOT NULL DEFAULT 0,
        is_checked INTEGER NOT NULL DEFAULT 0,
        checked_at TEXT,
        checked_by_user_id TEXT,
        updated_at TEXT NOT NULL
      );
    `);

    runMigrations(sqlite);

    const cols = sqlite
      .prepare("PRAGMA table_info(shopping_list_items)")
      .all() as Array<{ name: string }>;
    expect(cols.some((c) => c.name === "is_dismissed")).toBe(true);
    expect(cols.some((c) => c.name === "dismissed_at")).toBe(true);
  });

  it("resolves the current Sunday-anchored week plan when explicit mealPlanId is omitted", () => {
    const { db } = createTestDb();
    const store = getActiveStore(db);

    // Active shopping list starts linked to the seeded Monday-anchored week
    const list = getOrCreateActiveShoppingList(db, store.id);
    const stalePlanId = list.mealPlanId!;
    const recipe = db.select().from(schema.recipes).limit(1).get()!;
    const now = new Date().toISOString();

    // Switch week_start_day to Sunday and create a Sunday-anchored plan for the current week
    setWeekStartDaySetting(db, 0);
    const sundayWeekStart = getWeekStartIso(0, 0);
    const existingSundayPlan = db
      .select()
      .from(schema.mealPlans)
      .where(eq(schema.mealPlans.weekStartDate, sundayWeekStart))
      .get();

    const sundayPlanId = existingSundayPlan?.id ?? "sunday-plan-1";
    if (!existingSundayPlan) {
      db.insert(schema.mealPlans)
        .values({
          id: sundayPlanId,
          weekStartDate: sundayWeekStart,
          title: `Week of ${sundayWeekStart}`,
          status: "active",
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    db.insert(schema.mealPlanEntries)
      .values({
        id: "sunday-entry-1",
        mealPlanId: sundayPlanId,
        recipeId: recipe.id,
        dayOfWeek: 0,
        mealSlot: "dinner",
        sortOrder: 0,
      })
      .run();

    // Omitting explicit mealPlanId picks the current Sunday-anchored plan over the stale list plan
    expect(resolveSyncMealPlanId(db, store.id)).toBe(sundayPlanId);

    // Explicit mealPlanId is still honored directly
    expect(resolveSyncMealPlanId(db, store.id, stalePlanId)).toBe(stalePlanId);
  });
});

describe("Client Pending Mutation Reconciliation", () => {
  it("preserves queued offline checkoffs and deletes over stale server poll responses", () => {
    const pending = new Map<string, PendingShopMutation>([
      [
        "item-1",
        {
          type: "toggle",
          itemId: "item-1",
          shoppingListId: "list-1",
          isChecked: true,
          checkedByUserId: "user-1",
          queuedAt: 100,
        },
      ],
      [
        "item-2",
        {
          type: "delete",
          itemId: "item-2",
          shoppingListId: "list-1",
          queuedAt: 200,
        },
      ],
    ]);

    const serverResponse = {
      shoppingList: { id: "list-1", estimatedCheckoutCents: 1000 },
      items: [
        { id: "item-1", shoppingListId: "list-1", isChecked: false, lineTotalCents: 400 },
        { id: "item-2", shoppingListId: "list-1", isChecked: false, lineTotalCents: 600 },
      ],
    };

    const reconciled = applyPendingMutationsToShopData(serverResponse, pending);
    expect(reconciled.items).toHaveLength(1);
    expect(reconciled.items[0].id).toBe("item-1");
    expect(reconciled.items[0].isChecked).toBe(true);
    expect(reconciled.shoppingList.estimatedCheckoutCents).toBe(400);

    // Round-trip serialization
    const restored = deserializePendingMutations(serializePendingMutations(pending));
    expect(restored.size).toBe(2);
    expect(restored.get("item-1")?.type).toBe("toggle");
    expect(restored.get("item-2")?.type).toBe("delete");
  });

  it("prunes pending mutations belonging to completed or superseded shopping lists", () => {
    const pending = new Map<string, PendingShopMutation>([
      [
        "old-item",
        {
          type: "toggle",
          itemId: "old-item",
          shoppingListId: "list-old",
          isChecked: true,
          checkedByUserId: null,
          queuedAt: 100,
        },
      ],
      [
        "new-item",
        {
          type: "delete",
          itemId: "new-item",
          shoppingListId: "list-active",
          queuedAt: 200,
        },
      ],
    ]);

    const pruned = prunePendingMutationsForList(pending, "list-active");
    expect(pruned.has("old-item")).toBe(false);
    expect(pruned.has("new-item")).toBe(true);
  });
});
