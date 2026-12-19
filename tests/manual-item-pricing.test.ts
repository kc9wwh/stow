import Database from "better-sqlite3";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { describe, expect, it } from "vitest";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { seedDatabaseIfEmpty } from "@/db/seed";
import { recordGroceryTrip } from "@/lib/receipts/trips";
import {
  matchUnmatchedReceiptLineToShopItems,
  pickPreferredStoreItem,
  propagateStoreItemUpdateToActiveListsTx,
  resolveManualItemPricing,
  upsertStoreCatalogItemTx,
} from "@/lib/shopping/manual-pricing";
import {
  getOrCreateActiveShoppingList,
  recomputeShoppingListTotal,
} from "@/lib/shopping/sync";
import { getActiveStore } from "@/lib/stores/active";

function createSeededDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });
  seedDatabaseIfEmpty(db);
  return { sqlite, db };
}

function createMinimalStoreDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });
  const now = "2026-12-01T12:00:00.000Z";

  db.insert(schema.stores)
    .values({
      id: "store-1",
      slug: "test-market",
      name: "Test Market",
      location: "Test Town",
      isPrimary: 1,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  db.insert(schema.aisles)
    .values([
      { id: "aisle-dairy", storeId: "store-1", code: "dairy", name: "Dairy", sortOrder: 10 },
      { id: "aisle-pantry", storeId: "store-1", code: "pantry", name: "Pantry", sortOrder: 20 },
    ])
    .run();

  db.insert(schema.canonicalIngredients)
    .values([
      {
        id: "can-butter",
        canonicalName: "unsalted butter",
        displayName: "Unsalted Butter",
        category: "Dairy",
        defaultUnit: "lb",
        aliasesJson: JSON.stringify(["unsalted butter", "butter"]),
      },
      {
        id: "can-milk",
        canonicalName: "whole milk",
        displayName: "Whole Milk",
        category: "Dairy",
        defaultUnit: "gallon",
        aliasesJson: JSON.stringify(["whole milk", "milk"]),
      },
    ])
    .run();

  db.insert(schema.storeItems)
    .values([
      {
        id: "si-butter",
        storeId: "store-1",
        aisleId: "aisle-dairy",
        canonicalIngredientId: "can-butter",
        productName: "Land O'Lakes Unsalted Butter",
        packageLabel: "1 lb pack",
        packageQty: 1,
        packageUnit: "lb",
        priceCents: 449,
        isPreferred: 1,
        priceSource: "template",
        receiptAliasesJson: "[]",
        lastPriceUpdatedAt: now,
      },
      {
        id: "si-milk",
        storeId: "store-1",
        aisleId: "aisle-dairy",
        canonicalIngredientId: "can-milk",
        productName: "Kemps Whole Milk",
        packageLabel: "1 gallon",
        packageQty: 1,
        packageUnit: "gallon",
        priceCents: 379,
        isPreferred: 1,
        priceSource: "template",
        receiptAliasesJson: "[]",
        lastPriceUpdatedAt: now,
      },
    ])
    .run();

  return { sqlite, db };
}

describe("resolveManualItemPricing", () => {
  it("auto-matches catalog items by canonical name, plural, productName, and receipt alias, reflecting receipt-updated prices", () => {
    const { db } = createSeededDb();
    const store = getActiveStore(db);

    const creamStoreItem = db
      .select()
      .from(schema.storeItems)
      .where(eq(schema.storeItems.storeId, store.id))
      .all()
      .find((i) => i.productName === "Kemps Heavy Whipping Cream")!;

    // Update price & learn alias via receipt sync
    recordGroceryTrip(db, {
      storeId: store.id,
      tripDate: "2026-12-10",
      actualTotalCents: 369,
      entryMethod: "receipt_scan",
      lineItems: [
        {
          storeItemId: creamStoreItem.id,
          rawReceiptLabel: "KMPS HVY WHP 16Z",
          quantity: 1,
          priceCents: 369,
          updateCatalogPrice: true,
          learnAlias: true,
        },
      ],
    });

    // 1. Canonical name match
    const byCanonical = resolveManualItemPricing(db, store.id, {
      displayName: "Heavy Cream",
    });
    expect(byCanonical.matchedVia).toBe("catalog_match");
    expect(byCanonical.storeItemId).toBe(creamStoreItem.id);
    expect(byCanonical.unitPriceCents).toBe(369);
    expect(byCanonical.aisleId).toBe(creamStoreItem.aisleId);
    expect(byCanonical.packageLabel).toBe(creamStoreItem.packageLabel);
    expect(byCanonical.isUnpriced).toBe(0);

    // 2. Product name match
    const byProduct = resolveManualItemPricing(db, store.id, {
      displayName: "Kemps Heavy Whipping Cream",
    });
    expect(byProduct.storeItemId).toBe(creamStoreItem.id);
    expect(byProduct.unitPriceCents).toBe(369);

    // 3. Learned receipt alias match
    const byReceiptAlias = resolveManualItemPricing(db, store.id, {
      displayName: "kmps hvy whp 16z",
    });
    expect(byReceiptAlias.storeItemId).toBe(creamStoreItem.id);
    expect(byReceiptAlias.unitPriceCents).toBe(369);

    // 4. Plural match
    const byPlural = resolveManualItemPricing(db, store.id, {
      displayName: "chicken breasts",
    });
    expect(byPlural.matchedVia).toBe("catalog_match");
    expect(byPlural.unitPriceCents).toBeGreaterThan(0);
    expect(byPlural.isUnpriced).toBe(0);
  });

  it("prefers isPreferred = 1 when multiple store items share a canonical ingredient", () => {
    const { db } = createMinimalStoreDb();
    const now = "2026-12-05T12:00:00.000Z";

    // Demote si-milk and add a newer preferred organic milk
    db.update(schema.storeItems)
      .set({ isPreferred: 0 })
      .where(eq(schema.storeItems.id, "si-milk"))
      .run();

    db.insert(schema.storeItems)
      .values({
        id: "si-milk-preferred",
        storeId: "store-1",
        aisleId: "aisle-dairy",
        canonicalIngredientId: "can-milk",
        productName: "Organic Valley Whole Milk",
        packageLabel: "1/2 gallon",
        packageQty: 0.5,
        packageUnit: "gallon",
        priceCents: 499,
        isPreferred: 1,
        priceSource: "manual",
        receiptAliasesJson: "[]",
        lastPriceUpdatedAt: now,
      })
      .run();

    const picked = pickPreferredStoreItem(
      db.select().from(schema.storeItems).where(eq(schema.storeItems.canonicalIngredientId, "can-milk")).all()
    );
    expect(picked?.id).toBe("si-milk-preferred");

    const byCanonical = resolveManualItemPricing(db, "store-1", {
      displayName: "Whole Milk",
      canonicalIngredientId: "can-milk",
    });
    expect(byCanonical.storeItemId).toBe("si-milk-preferred");
    expect(byCanonical.unitPriceCents).toBe(499);

    const byName = resolveManualItemPricing(db, "store-1", {
      displayName: "Whole Milk",
    });
    expect(byName.storeItemId).toBe("si-milk-preferred");
    expect(byName.unitPriceCents).toBe(499);
  });

  it("prevents false positive single-token matches (Peanut Butter vs Butter, Almond Milk vs Milk) and marks unknown items unpriced", () => {
    const { db } = createMinimalStoreDb();

    const peanutButter = resolveManualItemPricing(db, "store-1", {
      displayName: "Peanut Butter",
    });
    expect(peanutButter.matchedVia).toBe("none");
    expect(peanutButter.storeItemId).toBeNull();
    expect(peanutButter.unitPriceCents).toBe(0);
    expect(peanutButter.isUnpriced).toBe(1);

    const almondMilk = resolveManualItemPricing(db, "store-1", {
      displayName: "Almond Milk",
    });
    expect(almondMilk.matchedVia).toBe("none");
    expect(almondMilk.storeItemId).toBeNull();
    expect(almondMilk.unitPriceCents).toBe(0);
    expect(almondMilk.isUnpriced).toBe(1);
  });

  it("honors explicit aisle overrides while defaulting to catalog aisle when omitted", () => {
    const { db } = createMinimalStoreDb();

    const autoAisle = resolveManualItemPricing(db, "store-1", {
      displayName: "Unsalted Butter",
    });
    expect(autoAisle.aisleId).toBe("aisle-dairy");
    expect(autoAisle.unitPriceCents).toBe(449);

    const explicitAisle = resolveManualItemPricing(db, "store-1", {
      displayName: "Unsalted Butter",
      explicitAisleId: "aisle-pantry",
    });
    expect(explicitAisle.aisleId).toBe("aisle-pantry");
    expect(explicitAisle.unitPriceCents).toBe(449);
  });

  it("falls back to most recent matching receipt trip history when no store catalog entry exists", () => {
    const { db } = createMinimalStoreDb();

    recordGroceryTrip(db, {
      storeId: "store-1",
      tripDate: "2026-12-01",
      actualTotalCents: 399,
      entryMethod: "receipt_scan",
      lineItems: [
        {
          storeItemId: null,
          rawReceiptLabel: "OAT MILK",
          quantity: 1,
          priceCents: 399,
        },
      ],
    });

    recordGroceryTrip(db, {
      storeId: "store-1",
      tripDate: "2026-12-10",
      actualTotalCents: 858,
      entryMethod: "receipt_scan",
      lineItems: [
        {
          storeItemId: null,
          rawReceiptLabel: "OAT MILK",
          quantity: 2,
          priceCents: 858,
        },
      ],
    });

    const resolved = resolveManualItemPricing(db, "store-1", {
      displayName: "Oat Milk",
      explicitAisleId: "aisle-dairy",
    });
    expect(resolved.matchedVia).toBe("receipt_history");
    expect(resolved.storeItemId).toBeNull();
    expect(resolved.unitPriceCents).toBe(429);
    expect(resolved.isUnpriced).toBe(0);
    expect(resolved.aisleId).toBe("aisle-dairy");
  });
});

describe("upsertStoreCatalogItemTx & in-aisle manual catalog persistence", () => {
  it("persists an unlinked manual item to store_items when edited above $0.00 so future adds retain the price", () => {
    const { db } = createMinimalStoreDb();
    const list = getOrCreateActiveShoppingList(db, "store-1");
    const now = "2026-12-11T10:00:00.000Z";

    const initial = resolveManualItemPricing(db, "store-1", {
      displayName: "Birthday Candles",
    });
    expect(initial.isUnpriced).toBe(1);
    expect(initial.unitPriceCents).toBe(0);

    const itemId = "shop-candles-1";
    db.insert(schema.shoppingListItems)
      .values({
        id: itemId,
        shoppingListId: list.id,
        canonicalIngredientId: initial.canonicalIngredientId,
        storeItemId: initial.storeItemId,
        aisleId: initial.aisleId,
        displayName: "Birthday Candles",
        requiredQtySummary: "Manual item",
        packagesToBuy: 1,
        packageLabel: initial.packageLabel,
        unitPriceCents: initial.unitPriceCents,
        lineTotalCents: 0,
        source: "manual",
        isUnpriced: initial.isUnpriced,
        isChecked: 0,
        updatedAt: now,
      })
      .run();

    // Simulate in-aisle PATCH setting price to $3.49 in pantry aisle
    db.transaction((tx) => {
      const upserted = upsertStoreCatalogItemTx(tx, {
        storeId: "store-1",
        productName: "Birthday Candles",
        aisleId: "aisle-pantry",
        packageLabel: "1 item",
        packageQty: 1,
        packageUnit: "each",
        priceCents: 349,
        priceSource: "manual",
        now,
      });

      tx.update(schema.shoppingListItems)
        .set({
          storeItemId: upserted.storeItem.id,
          canonicalIngredientId: upserted.canonicalId,
          aisleId: upserted.storeItem.aisleId,
          unitPriceCents: 349,
          lineTotalCents: 349,
          isUnpriced: 0,
          updatedAt: now,
        })
        .where(eq(schema.shoppingListItems.id, itemId))
        .run();
    });

    // Future manual add resolves $3.49 and aisle-pantry automatically
    const future = resolveManualItemPricing(db, "store-1", {
      displayName: "Birthday Candles",
    });
    expect(future.matchedVia).toBe("catalog_match");
    expect(future.unitPriceCents).toBe(349);
    expect(future.aisleId).toBe("aisle-pantry");
    expect(future.isUnpriced).toBe(0);
  });

  it("links unlinked recipe_ingredients matching the newly created catalog item", () => {
    const { db } = createMinimalStoreDb();
    const now = "2026-12-11T10:00:00.000Z";

    db.insert(schema.recipes)
      .values({
        id: "rec-1",
        title: "Test Recipe",
        instructionsJson: '["Cook"]',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.insert(schema.recipeIngredients)
      .values({
        id: "ri-1",
        recipeId: "rec-1",
        canonicalIngredientId: null,
        rawText: "1 jar chili crisp",
        canonicalNameFallback: "chili crisp",
        quantity: 1,
        unit: "jar",
        sortOrder: 0,
      })
      .run();

    const upserted = db.transaction((tx) =>
      upsertStoreCatalogItemTx(tx, {
        storeId: "store-1",
        productName: "Chili Crisp",
        aisleId: "aisle-pantry",
        packageLabel: "7 oz jar",
        packageQty: 7,
        packageUnit: "oz",
        priceCents: 499,
        priceSource: "manual",
        now,
      })
    );

    const updatedIng = db
      .select()
      .from(schema.recipeIngredients)
      .where(eq(schema.recipeIngredients.id, "ri-1"))
      .get()!;
    expect(updatedIng.canonicalIngredientId).toBe(upserted.canonicalId);
  });
});

describe("Receipt-to-catalog creation & manual shop item matching", () => {
  it("matches unmatched receipt lines to unlinked manual shopping list items without false positives", () => {
    const unlinked = [
      { id: "s1", displayName: "Birthday Candles", aisleId: "aisle-pantry" },
      { id: "s2", displayName: "Oat Milk", aisleId: "aisle-dairy" },
      { id: "s3", displayName: "Paper towels", aisleId: "aisle-pantry" },
    ];

    expect(
      matchUnmatchedReceiptLineToShopItems("BIRTHDAY CANDLES 24CT", undefined, unlinked)?.id
    ).toBe("s1");

    expect(
      matchUnmatchedReceiptLineToShopItems("CHOBANI OAT MLK", "oat milk", unlinked)?.id
    ).toBe("s2");

    expect(
      matchUnmatchedReceiptLineToShopItems("TOILET PAPER 12PK", undefined, unlinked)
    ).toBeNull();
  });

  it("creates catalog items on receipt scan for unit, multi-qty, and per_lb lines and resolves future manual adds", () => {
    const { db } = createMinimalStoreDb();

    const res = recordGroceryTrip(db, {
      storeId: "store-1",
      tripDate: "2026-12-12",
      actualTotalCents: 1847,
      entryMethod: "receipt_scan",
      lineItems: [
        {
          storeItemId: null,
          rawReceiptLabel: "BIRTHDAY CANDLES 24CT",
          quantity: 1,
          priceCents: 349,
          pricingBasis: "unit",
          createCatalogItem: {
            productName: "Birthday Candles",
            canonicalName: "birthday candles",
            aisleId: "aisle-pantry",
            packageLabel: "24 ct box",
            packageQty: 1,
            packageUnit: "each",
          },
        },
        {
          storeItemId: null,
          rawReceiptLabel: "CHOBANI OAT MLK 52Z",
          quantity: 2,
          priceCents: 500,
          pricingBasis: "unit",
          unitPriceCents: 250,
          createCatalogItem: {
            productName: "Chobani Oat Milk",
            canonicalName: "oat milk",
            aisleId: "aisle-dairy",
            packageLabel: "52 oz carton",
            packageQty: 1,
            packageUnit: "each",
          },
        },
        {
          storeItemId: null,
          rawReceiptLabel: "HONEYCRISP APPLES LB",
          quantity: 1,
          priceCents: 998,
          pricingBasis: "per_lb",
          unitPriceCents: 499,
          weight: 2.0,
          createCatalogItem: {
            productName: "Honeycrisp Apples",
            canonicalName: "honeycrisp apples",
            aisleId: "aisle-pantry",
            packageLabel: "1 lb",
            packageQty: 1,
            packageUnit: "lb",
          },
        },
      ],
    });

    expect(res.createdCatalogItemsCount).toBe(3);
    expect(res.updatedPricesCount).toBe(3);
    expect(res.learnedAliasesCount).toBe(3);

    const candles = resolveManualItemPricing(db, "store-1", {
      displayName: "Birthday Candles",
    });
    expect(candles.matchedVia).toBe("catalog_match");
    expect(candles.unitPriceCents).toBe(349);
    expect(candles.packageLabel).toBe("24 ct box");

    const oatMilk = resolveManualItemPricing(db, "store-1", {
      displayName: "Oat Milk",
    });
    expect(oatMilk.unitPriceCents).toBe(250);
    expect(oatMilk.aisleId).toBe("aisle-dairy");

    const apples = resolveManualItemPricing(db, "store-1", {
      displayName: "HONEYCRISP APPLES LB",
    });
    expect(apples.unitPriceCents).toBe(499);
  });
});

describe("propagateStoreItemUpdateToActiveListsTx", () => {
  it("refreshes unchecked items and totals on active lists while preserving checked items and completed lists", () => {
    const { db } = createMinimalStoreDb();
    const now = "2026-12-12T10:00:00.000Z";

    const activeList = getOrCreateActiveShoppingList(db, "store-1");
    db.insert(schema.shoppingListItems)
      .values([
        {
          id: "active-butter",
          shoppingListId: activeList.id,
          canonicalIngredientId: "can-butter",
          storeItemId: "si-butter",
          aisleId: "aisle-dairy",
          displayName: "Unsalted Butter",
          packagesToBuy: 2,
          packageLabel: "1 lb pack",
          unitPriceCents: 449,
          lineTotalCents: 898,
          source: "manual",
          isUnpriced: 0,
          isChecked: 0,
          updatedAt: now,
        },
        {
          id: "active-checked-milk",
          shoppingListId: activeList.id,
          canonicalIngredientId: "can-milk",
          storeItemId: "si-milk",
          aisleId: "aisle-dairy",
          displayName: "Whole Milk",
          packagesToBuy: 1,
          packageLabel: "1 gallon",
          unitPriceCents: 379,
          lineTotalCents: 379,
          source: "manual",
          isUnpriced: 0,
          isChecked: 1,
          updatedAt: now,
        },
        {
          id: "active-unpriced-candles",
          shoppingListId: activeList.id,
          canonicalIngredientId: null,
          storeItemId: null,
          aisleId: null,
          displayName: "Birthday Candles",
          packagesToBuy: 1,
          packageLabel: "1 item",
          unitPriceCents: 0,
          lineTotalCents: 0,
          source: "manual",
          isUnpriced: 1,
          isChecked: 0,
          updatedAt: now,
        },
      ])
      .run();
    recomputeShoppingListTotal(db, activeList.id);

    // Also create a completed historical list that must NOT be mutated
    db.insert(schema.shoppingLists)
      .values({
        id: "completed-list",
        storeId: "store-1",
        status: "completed",
        estimatedCheckoutCents: 449,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(schema.shoppingListItems)
      .values({
        id: "completed-butter",
        shoppingListId: "completed-list",
        canonicalIngredientId: "can-butter",
        storeItemId: "si-butter",
        aisleId: "aisle-dairy",
        displayName: "Unsalted Butter",
        packagesToBuy: 1,
        packageLabel: "1 lb pack",
        unitPriceCents: 449,
        lineTotalCents: 449,
        source: "manual",
        isUnpriced: 0,
        isChecked: 0,
        updatedAt: now,
      })
      .run();

    // Update butter & milk via receipt scan + create Birthday Candles catalog item (NOT completing activeList)
    recordGroceryTrip(db, {
      storeId: "store-1",
      shoppingListId: activeList.id,
      markListCompleted: false,
      tripDate: "2026-12-12",
      actualTotalCents: 1200,
      entryMethod: "receipt_scan",
      lineItems: [
        {
          storeItemId: "si-butter",
          rawReceiptLabel: "LOL BUTTER",
          quantity: 1,
          priceCents: 525,
        },
        {
          storeItemId: "si-milk",
          rawReceiptLabel: "KMPS WHL MLK",
          quantity: 1,
          priceCents: 420,
        },
        {
          storeItemId: null,
          rawReceiptLabel: "CANDLES 24CT",
          quantity: 1,
          priceCents: 299,
          createCatalogItem: {
            productName: "Birthday Candles",
            canonicalName: "birthday candles",
            aisleId: "aisle-pantry",
            packageLabel: "24 ct",
          },
        },
      ],
    });

    const updatedButter = db
      .select()
      .from(schema.shoppingListItems)
      .where(eq(schema.shoppingListItems.id, "active-butter"))
      .get()!;
    expect(updatedButter.unitPriceCents).toBe(525);
    expect(updatedButter.lineTotalCents).toBe(1050);

    // Checked item stays at original price
    const checkedMilk = db
      .select()
      .from(schema.shoppingListItems)
      .where(eq(schema.shoppingListItems.id, "active-checked-milk"))
      .get()!;
    expect(checkedMilk.unitPriceCents).toBe(379);
    expect(checkedMilk.lineTotalCents).toBe(379);

    // Unpriced manual item gets linked, priced, aisled, and marked priced
    const pricedCandles = db
      .select()
      .from(schema.shoppingListItems)
      .where(eq(schema.shoppingListItems.id, "active-unpriced-candles"))
      .get()!;
    expect(pricedCandles.isUnpriced).toBe(0);
    expect(pricedCandles.unitPriceCents).toBe(299);
    expect(pricedCandles.lineTotalCents).toBe(299);
    expect(pricedCandles.aisleId).toBe("aisle-pantry");
    expect(pricedCandles.packageLabel).toBe("24 ct");
    expect(pricedCandles.storeItemId).toBeTruthy();

    const refreshedActiveList = db
      .select()
      .from(schema.shoppingLists)
      .where(eq(schema.shoppingLists.id, activeList.id))
      .get()!;
    expect(refreshedActiveList.estimatedCheckoutCents).toBe(1050 + 379 + 299);

    // Completed list stays untouched
    const completedButter = db
      .select()
      .from(schema.shoppingListItems)
      .where(eq(schema.shoppingListItems.id, "completed-butter"))
      .get()!;
    expect(completedButter.unitPriceCents).toBe(449);

    // Verify completed list status prevents propagation on markListCompleted: true
    recordGroceryTrip(db, {
      storeId: "store-1",
      shoppingListId: activeList.id,
      markListCompleted: true,
      tripDate: "2026-12-13",
      actualTotalCents: 600,
      entryMethod: "receipt_scan",
      lineItems: [
        {
          storeItemId: "si-butter",
          rawReceiptLabel: "LOL BUTTER",
          quantity: 1,
          priceCents: 600,
        },
      ],
    });

    const butterAfterComplete = db
      .select()
      .from(schema.shoppingListItems)
      .where(eq(schema.shoppingListItems.id, "active-butter"))
      .get()!;
    expect(butterAfterComplete.unitPriceCents).toBe(525);
    const listAfterComplete = db
      .select()
      .from(schema.shoppingLists)
      .where(
        and(
          eq(schema.shoppingLists.id, activeList.id),
          eq(schema.shoppingLists.status, "completed")
        )
      )
      .get();
    expect(listAfterComplete?.estimatedCheckoutCents).toBe(1050 + 379 + 299);
  });
});
