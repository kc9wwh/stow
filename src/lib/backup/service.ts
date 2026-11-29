import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { getUploadsDir } from "@/db";
import * as schema from "@/db/schema";
import {
  aisles,
  appSettings,
  canonicalIngredients,
  groceryTripItems,
  groceryTrips,
  mealPlanEntries,
  mealPlans,
  pantryItems,
  recipeIngredients,
  recipeRatings,
  recipes,
  shoppingListItems,
  shoppingLists,
  storeItems,
  stores,
  users,
} from "@/db/schema";
import {
  SAFE_UPLOAD_FILENAME_REGEX,
  StowBackupSchema,
  type StowBackup,
} from "./schema";

const EXT_TO_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface ExportBackupOptions {
  includeApiKey?: boolean;
  includeUploads?: boolean;
  uploadsDir?: string;
}

export interface ImportBackupOptions {
  uploadsDir?: string;
}

export interface ImportBackupSummary {
  counts: {
    users: number;
    stores: number;
    storeItems: number;
    pantryItems: number;
    recipes: number;
    mealPlans: number;
    shoppingLists: number;
    groceryTrips: number;
    uploads: number;
  };
  preservedExistingApiKey: boolean;
}

export function exportStowBackup(
  db: BetterSQLite3Database<typeof schema>,
  options: ExportBackupOptions = {}
): StowBackup {
  const includeApiKey = Boolean(options.includeApiKey);
  const includeUploads = options.includeUploads !== false;
  const uploadsDir = options.uploadsDir ?? getUploadsDir();

  const allAppSettings = db.select().from(appSettings).all();
  const filteredSettings = includeApiKey
    ? allAppSettings
    : allAppSettings.filter((s) => s.key !== "gemini_api_key");

  const hasApiKeyInExport = filteredSettings.some((s) => s.key === "gemini_api_key");

  const allRecipes = db.select().from(recipes).all();
  const allTrips = db.select().from(groceryTrips).all();

  const uploads: StowBackup["uploads"] = {};
  if (includeUploads) {
    const filenames = new Set<string>();
    for (const r of allRecipes) {
      if (r.imagePath && SAFE_UPLOAD_FILENAME_REGEX.test(r.imagePath)) {
        filenames.add(r.imagePath);
      }
    }
    for (const t of allTrips) {
      if (t.receiptImagePath && SAFE_UPLOAD_FILENAME_REGEX.test(t.receiptImagePath)) {
        filenames.add(t.receiptImagePath);
      }
    }

    const resolvedUploadsDir = path.resolve(uploadsDir);
    for (const filename of filenames) {
      const target = path.resolve(resolvedUploadsDir, filename);
      if (!target.startsWith(resolvedUploadsDir + path.sep)) continue;
      if (!fs.existsSync(target)) continue;

      const bytes = fs.readFileSync(target);
      if (bytes.byteLength > MAX_UPLOAD_BYTES) continue;

      const ext = filename.split(".").pop()?.toLowerCase() ?? "jpg";
      uploads[filename] = {
        mimeType: EXT_TO_MIME[ext] ?? "image/jpeg",
        base64: bytes.toString("base64"),
      };
    }
  }

  return StowBackupSchema.parse({
    backupVersion: "1.0.0",
    appVersion: "0.1.0",
    exportedAt: new Date().toISOString(),
    includesApiKey: hasApiKeyInExport,
    data: {
      users: db.select().from(users).all(),
      appSettings: filteredSettings,
      stores: db.select().from(stores).all(),
      aisles: db.select().from(aisles).all(),
      canonicalIngredients: db.select().from(canonicalIngredients).all(),
      storeItems: db.select().from(storeItems).all(),
      pantryItems: db.select().from(pantryItems).all(),
      recipes: allRecipes,
      recipeIngredients: db.select().from(recipeIngredients).all(),
      recipeRatings: db.select().from(recipeRatings).all(),
      mealPlans: db.select().from(mealPlans).all(),
      mealPlanEntries: db.select().from(mealPlanEntries).all(),
      shoppingLists: db.select().from(shoppingLists).all(),
      shoppingListItems: db.select().from(shoppingListItems).all(),
      groceryTrips: allTrips,
      groceryTripItems: db.select().from(groceryTripItems).all(),
    },
    uploads,
  });
}

export function importStowBackup(
  db: BetterSQLite3Database<typeof schema>,
  rawBackup: unknown,
  options: ImportBackupOptions = {}
): ImportBackupSummary {
  const backup = StowBackupSchema.parse(rawBackup);
  const uploadsDir = options.uploadsDir ?? getUploadsDir();
  const d = backup.data;

  const backupHasApiKey = d.appSettings.some((s) => s.key === "gemini_api_key");
  let preservedExistingApiKey = false;

  db.transaction((tx) => {
    const existingApiKeyRow = !backupHasApiKey
      ? tx
          .select()
          .from(appSettings)
          .where(eq(appSettings.key, "gemini_api_key"))
          .get()
      : undefined;

    // Delete in FK-safe child -> parent order
    tx.delete(groceryTripItems).run();
    tx.delete(groceryTrips).run();
    tx.delete(shoppingListItems).run();
    tx.delete(shoppingLists).run();
    tx.delete(mealPlanEntries).run();
    tx.delete(mealPlans).run();
    tx.delete(recipeRatings).run();
    tx.delete(recipeIngredients).run();
    tx.delete(recipes).run();
    tx.delete(pantryItems).run();
    tx.delete(storeItems).run();
    tx.delete(aisles).run();
    tx.delete(stores).run();
    tx.delete(canonicalIngredients).run();
    tx.delete(appSettings).run();
    tx.delete(users).run();

    // Insert in FK-safe parent -> child order
    if (d.users.length > 0) tx.insert(users).values(d.users).run();
    if (d.stores.length > 0) tx.insert(stores).values(d.stores).run();
    if (d.aisles.length > 0) tx.insert(aisles).values(d.aisles).run();
    if (d.canonicalIngredients.length > 0) {
      tx.insert(canonicalIngredients).values(d.canonicalIngredients).run();
    }
    if (d.storeItems.length > 0) tx.insert(storeItems).values(d.storeItems).run();
    if (d.pantryItems.length > 0) tx.insert(pantryItems).values(d.pantryItems).run();
    if (d.recipes.length > 0) tx.insert(recipes).values(d.recipes).run();
    if (d.recipeIngredients.length > 0) {
      tx.insert(recipeIngredients).values(d.recipeIngredients).run();
    }
    if (d.recipeRatings.length > 0) tx.insert(recipeRatings).values(d.recipeRatings).run();
    if (d.mealPlans.length > 0) tx.insert(mealPlans).values(d.mealPlans).run();
    if (d.mealPlanEntries.length > 0) {
      tx.insert(mealPlanEntries).values(d.mealPlanEntries).run();
    }
    if (d.shoppingLists.length > 0) tx.insert(shoppingLists).values(d.shoppingLists).run();
    if (d.shoppingListItems.length > 0) {
      tx.insert(shoppingListItems).values(d.shoppingListItems).run();
    }
    if (d.groceryTrips.length > 0) tx.insert(groceryTrips).values(d.groceryTrips).run();
    if (d.groceryTripItems.length > 0) {
      tx.insert(groceryTripItems).values(d.groceryTripItems).run();
    }
    if (d.appSettings.length > 0) tx.insert(appSettings).values(d.appSettings).run();

    if (existingApiKeyRow) {
      tx.insert(appSettings).values(existingApiKeyRow).run();
      preservedExistingApiKey = true;
    }
  });

  // Restore embedded upload assets after DB commit
  let restoredUploads = 0;
  const resolvedUploadsDir = path.resolve(uploadsDir);
  fs.mkdirSync(resolvedUploadsDir, { recursive: true });

  for (const [filename, entry] of Object.entries(backup.uploads)) {
    if (!SAFE_UPLOAD_FILENAME_REGEX.test(filename)) continue;
    const target = path.resolve(resolvedUploadsDir, filename);
    if (!target.startsWith(resolvedUploadsDir + path.sep)) continue;

    const cleanBase64 = entry.base64.includes(",")
      ? entry.base64.split(",")[1]
      : entry.base64;
    const buffer = Buffer.from(cleanBase64, "base64");
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_UPLOAD_BYTES) continue;

    fs.writeFileSync(target, buffer);
    restoredUploads++;
  }

  return {
    counts: {
      users: d.users.length,
      stores: d.stores.length,
      storeItems: d.storeItems.length,
      pantryItems: d.pantryItems.length,
      recipes: d.recipes.length,
      mealPlans: d.mealPlans.length,
      shoppingLists: d.shoppingLists.length,
      groceryTrips: d.groceryTrips.length,
      uploads: restoredUploads,
    },
    preservedExistingApiKey,
  };
}
