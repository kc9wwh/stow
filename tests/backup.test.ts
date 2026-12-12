import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { seedDatabaseIfEmpty } from "@/db/seed";
import { exportStowBackup, importStowBackup } from "@/lib/backup/service";

const tempDirs: string[] = [];

function createTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), "stow-backup-test-"));
  tempDirs.push(uploadsDir);
  return { sqlite, db, uploadsDir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Stow Backup & Restore", () => {
  it("exports full state + uploads and restores cleanly into a fresh database", () => {
    const src = createTestDb();
    seedDatabaseIfEmpty(src.db);

    // Attach an uploaded image to one recipe and customize a store item's receipt alias
    const recipe = src.db.select().from(schema.recipes).limit(1).get()!;
    src.db
      .update(schema.recipes)
      .set({ imagePath: "test-card.png" })
      .where(eq(schema.recipes.id, recipe.id))
      .run();
    fs.writeFileSync(
      path.join(src.uploadsDir, "test-card.png"),
      Buffer.from("fake-png-bytes")
    );

    const storeItem = src.db.select().from(schema.storeItems).limit(1).get()!;
    src.db
      .update(schema.storeItems)
      .set({
        priceCents: 987,
        receiptAliasesJson: JSON.stringify(["CUSTOM ALIAS 1"]),
      })
      .where(eq(schema.storeItems.id, storeItem.id))
      .run();

    const backup = exportStowBackup(src.db, {
      includeUploads: true,
      uploadsDir: src.uploadsDir,
    });

    expect(backup.backupVersion).toBe("1.0.0");
    expect(backup.data.stores).toHaveLength(1);
    expect(backup.data.recipes.length).toBeGreaterThanOrEqual(4);
    expect(backup.uploads["test-card.png"]).toBeDefined();

    // Restore into a second clean database
    const dst = createTestDb();
    const summary = importStowBackup(dst.db, backup, { uploadsDir: src.uploadsDir });

    expect(summary.counts.stores).toBe(1);
    expect(summary.counts.recipes).toBe(backup.data.recipes.length);
    expect(summary.counts.uploads).toBe(1);

    const restoredItem = dst.db
      .select()
      .from(schema.storeItems)
      .where(eq(schema.storeItems.id, storeItem.id))
      .get()!;
    expect(restoredItem.priceCents).toBe(987);
    expect(JSON.parse(restoredItem.receiptAliasesJson)).toEqual(["CUSTOM ALIAS 1"]);

    const restoredImg = fs.readFileSync(path.join(src.uploadsDir, "test-card.png"));
    expect(restoredImg.toString()).toBe("fake-png-bytes");
  });

  it("excludes gemini_api_key by default and preserves target instance API key on restore", () => {
    const src = createTestDb();
    seedDatabaseIfEmpty(src.db);
    const now = new Date().toISOString();
    src.db
      .insert(schema.appSettings)
      .values({ key: "gemini_api_key", value: "AIza-source-secret", updatedAt: now })
      .run();

    const safeBackup = exportStowBackup(src.db, {
      includeApiKey: false,
      uploadsDir: src.uploadsDir,
    });
    expect(safeBackup.includesApiKey).toBe(false);
    expect(
      safeBackup.data.appSettings.some((s) => s.key === "gemini_api_key")
    ).toBe(false);

    // Target database already has its own API key configured
    const dst = createTestDb();
    dst.db
      .insert(schema.appSettings)
      .values({ key: "gemini_api_key", value: "AIza-target-keep-me", updatedAt: now })
      .run();

    const summary = importStowBackup(dst.db, safeBackup, {
      uploadsDir: dst.uploadsDir,
    });
    expect(summary.preservedExistingApiKey).toBe(true);

    const keyRow = dst.db
      .select()
      .from(schema.appSettings)
      .where(eq(schema.appSettings.key, "gemini_api_key"))
      .get();
    expect(keyRow?.value).toBe("AIza-target-keep-me");
  });

  it("includes and restores gemini_api_key when explicitly opted in", () => {
    const src = createTestDb();
    seedDatabaseIfEmpty(src.db);
    const now = new Date().toISOString();
    src.db
      .insert(schema.appSettings)
      .values({ key: "gemini_api_key", value: "AIza-explicit-key", updatedAt: now })
      .run();

    const fullBackup = exportStowBackup(src.db, {
      includeApiKey: true,
      uploadsDir: src.uploadsDir,
    });
    expect(fullBackup.includesApiKey).toBe(true);

    const dst = createTestDb();
    importStowBackup(dst.db, fullBackup, { uploadsDir: src.uploadsDir });

    const keyRow = dst.db
      .select()
      .from(schema.appSettings)
      .where(eq(schema.appSettings.key, "gemini_api_key"))
      .get();
    expect(keyRow?.value).toBe("AIza-explicit-key");
  });

  it("rejects malformed backup JSON without wiping existing database state", () => {
    const dst = createTestDb();
    seedDatabaseIfEmpty(dst.db);
    const beforeCount = dst.db.select().from(schema.recipes).all().length;

    expect(() =>
      importStowBackup(dst.db, { backupVersion: "9.9.9", data: {} })
    ).toThrow();

    const afterCount = dst.db.select().from(schema.recipes).all().length;
    expect(afterCount).toBe(beforeCount);
  });

  it("preserves dismissed shopping list items and imports legacy backups missing dismissal fields", () => {
    const src = createTestDb();
    seedDatabaseIfEmpty(src.db);

    const store = src.db.select().from(schema.stores).limit(1).get()!;
    const now = new Date().toISOString();
    src.db
      .insert(schema.shoppingLists)
      .values({
        id: "list-1",
        mealPlanId: null,
        storeId: store.id,
        status: "active",
        estimatedCheckoutCents: 349,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    src.db
      .insert(schema.shoppingListItems)
      .values([
        {
          id: "item-active",
          shoppingListId: "list-1",
          displayName: "Milk",
          requiredQtySummary: "1 gal",
          packagesToBuy: 1,
          packageLabel: "1 gal",
          unitPriceCents: 349,
          lineTotalCents: 349,
          source: "meal_plan",
          isUnpriced: 0,
          isChecked: 0,
          isDismissed: 0,
          dismissedAt: null,
          updatedAt: now,
        },
        {
          id: "item-dismissed",
          shoppingListId: "list-1",
          displayName: "Salt",
          requiredQtySummary: "1 tsp",
          packagesToBuy: 1,
          packageLabel: "26 oz",
          unitPriceCents: 99,
          lineTotalCents: 99,
          source: "meal_plan",
          isUnpriced: 0,
          isChecked: 0,
          isDismissed: 1,
          dismissedAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const backup = exportStowBackup(src.db, {
      includeUploads: false,
      uploadsDir: src.uploadsDir,
    });

    const dst = createTestDb();
    importStowBackup(dst.db, backup, { uploadsDir: dst.uploadsDir });

    const restoredDismissed = dst.db
      .select()
      .from(schema.shoppingListItems)
      .where(eq(schema.shoppingListItems.id, "item-dismissed"))
      .get();
    expect(restoredDismissed?.isDismissed).toBe(1);
    expect(restoredDismissed?.dismissedAt).toBe(now);

    // Simulate a legacy v0.1.0 backup missing isDismissed/dismissedAt
    const legacyBackup = structuredClone(backup) as unknown as {
      data: { shoppingListItems: Array<Record<string, unknown>> };
    };
    for (const item of legacyBackup.data.shoppingListItems) {
      delete item.isDismissed;
      delete item.dismissedAt;
    }

    const legacyDst = createTestDb();
    importStowBackup(legacyDst.db, legacyBackup, { uploadsDir: legacyDst.uploadsDir });
    const legacyRestored = legacyDst.db
      .select()
      .from(schema.shoppingListItems)
      .where(eq(schema.shoppingListItems.id, "item-active"))
      .get();
    expect(legacyRestored?.isDismissed).toBe(0);
    expect(legacyRestored?.dismissedAt).toBeNull();
  });

  it("preserves recipe ingredient sections and imports legacy backups missing section", () => {
    const src = createTestDb();
    seedDatabaseIfEmpty(src.db);

    const recipe = src.db.select().from(schema.recipes).limit(1).get()!;
    const firstIng = src.db
      .select()
      .from(schema.recipeIngredients)
      .where(eq(schema.recipeIngredients.recipeId, recipe.id))
      .limit(1)
      .get()!;

    src.db
      .update(schema.recipeIngredients)
      .set({ section: "For the Marinade" })
      .where(eq(schema.recipeIngredients.id, firstIng.id))
      .run();

    const backup = exportStowBackup(src.db, {
      includeUploads: false,
      uploadsDir: src.uploadsDir,
    });

    const dst = createTestDb();
    importStowBackup(dst.db, backup, { uploadsDir: dst.uploadsDir });

    const restoredIng = dst.db
      .select()
      .from(schema.recipeIngredients)
      .where(eq(schema.recipeIngredients.id, firstIng.id))
      .get();
    expect(restoredIng?.section).toBe("For the Marinade");

    // Simulate legacy backup JSON without section field on recipeIngredients
    const legacyBackup = structuredClone(backup) as unknown as {
      data: { recipeIngredients: Array<Record<string, unknown>> };
    };
    for (const ing of legacyBackup.data.recipeIngredients) {
      delete ing.section;
    }

    const legacyDst = createTestDb();
    importStowBackup(legacyDst.db, legacyBackup, { uploadsDir: legacyDst.uploadsDir });
    const legacyIng = legacyDst.db
      .select()
      .from(schema.recipeIngredients)
      .where(eq(schema.recipeIngredients.id, firstIng.id))
      .get();
    expect(legacyIng?.section).toBeNull();
  });

  it("preserves weighted grocery trip items and imports legacy trip items missing pricingBasis/unitPriceCents/weight", () => {
    const src = createTestDb();
    seedDatabaseIfEmpty(src.db);

    const store = src.db.select().from(schema.stores).limit(1).get()!;
    const now = new Date().toISOString();
    src.db
      .insert(schema.groceryTrips)
      .values({
        id: "trip-weighted",
        storeId: store.id,
        tripDate: "2026-12-03",
        actualTotalCents: 770,
        entryMethod: "receipt_scan",
        createdAt: now,
      })
      .run();

    src.db
      .insert(schema.groceryTripItems)
      .values([
        {
          id: "gti-weighted",
          tripId: "trip-weighted",
          storeItemId: null,
          rawReceiptLabel: "CHKN BRST BNLS LB",
          quantity: 1,
          priceCents: 770,
          pricingBasis: "per_lb",
          unitPriceCents: 329,
          weight: 2.34,
          priceUpdatedCatalog: 1,
        },
        {
          id: "gti-unit",
          tripId: "trip-weighted",
          storeItemId: null,
          rawReceiptLabel: "ONION YELLOW 3LB",
          quantity: 1,
          priceCents: 249,
          pricingBasis: "unit",
          unitPriceCents: 249,
          weight: null,
          priceUpdatedCatalog: 1,
        },
      ])
      .run();

    const backup = exportStowBackup(src.db, {
      includeUploads: false,
      uploadsDir: src.uploadsDir,
    });

    const dst = createTestDb();
    importStowBackup(dst.db, backup, { uploadsDir: dst.uploadsDir });

    const restoredWeighted = dst.db
      .select()
      .from(schema.groceryTripItems)
      .where(eq(schema.groceryTripItems.id, "gti-weighted"))
      .get();
    expect(restoredWeighted?.pricingBasis).toBe("per_lb");
    expect(restoredWeighted?.unitPriceCents).toBe(329);
    expect(restoredWeighted?.weight).toBe(2.34);

    // Simulate a legacy backup missing pricingBasis, unitPriceCents, and weight
    const legacyBackup = structuredClone(backup) as unknown as {
      data: { groceryTripItems: Array<Record<string, unknown>> };
    };
    for (const item of legacyBackup.data.groceryTripItems) {
      delete item.pricingBasis;
      delete item.unitPriceCents;
      delete item.weight;
    }

    const legacyDst = createTestDb();
    importStowBackup(legacyDst.db, legacyBackup, { uploadsDir: legacyDst.uploadsDir });

    const legacyRestored = legacyDst.db
      .select()
      .from(schema.groceryTripItems)
      .where(eq(schema.groceryTripItems.id, "gti-unit"))
      .get();
    expect(legacyRestored?.pricingBasis).toBe("unit");
    expect(legacyRestored?.unitPriceCents).toBeNull();
    expect(legacyRestored?.weight).toBeNull();
  });

  it("preserves mealPlans targetBudgetCents and imports legacy backups missing targetBudgetCents", () => {
    const src = createTestDb();
    seedDatabaseIfEmpty(src.db);

    const activePlan = src.db
      .select()
      .from(schema.mealPlans)
      .where(eq(schema.mealPlans.status, "active"))
      .get()!;
    src.db
      .update(schema.mealPlans)
      .set({ targetBudgetCents: 3500 })
      .where(eq(schema.mealPlans.id, activePlan.id))
      .run();

    const backup = exportStowBackup(src.db, {
      includeUploads: false,
      uploadsDir: src.uploadsDir,
    });

    const dst = createTestDb();
    importStowBackup(dst.db, backup, { uploadsDir: dst.uploadsDir });
    const restoredPlan = dst.db
      .select()
      .from(schema.mealPlans)
      .where(eq(schema.mealPlans.id, activePlan.id))
      .get();
    expect(restoredPlan?.targetBudgetCents).toBe(3500);

    // Simulate legacy backup missing targetBudgetCents
    const legacyBackup = structuredClone(backup) as unknown as {
      data: { mealPlans: Array<Record<string, unknown>> };
    };
    for (const plan of legacyBackup.data.mealPlans) {
      delete plan.targetBudgetCents;
    }

    const legacyDst = createTestDb();
    importStowBackup(legacyDst.db, legacyBackup, { uploadsDir: legacyDst.uploadsDir });
    const legacyPlan = legacyDst.db
      .select()
      .from(schema.mealPlans)
      .where(eq(schema.mealPlans.id, activePlan.id))
      .get();
    expect(legacyPlan?.targetBudgetCents).toBeNull();
  });
});
