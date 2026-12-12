import { z } from "zod";

export const SAFE_UPLOAD_FILENAME_REGEX = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/;

export const BackupUserSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  avatarEmoji: z.string().default("🧑‍🍳"),
  avatarColor: z.string().default("#10b981"),
  role: z.enum(["leader", "member"]).default("member"),
  oidcSubject: z.string().nullable().default(null),
  oidcIssuer: z.string().nullable().default(null),
  email: z.string().nullable().default(null),
  createdAt: z.string().min(1),
});

export const BackupAppSettingSchema = z.object({
  key: z.string().min(1),
  value: z.string(),
  updatedAt: z.string().min(1),
});

export const BackupStoreSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  location: z.string().min(1),
  address: z.string().nullable().default(null),
  currency: z.string().default("USD"),
  schemaVersion: z.string().default("1.0.0"),
  sourceTemplate: z.string().nullable().default(null),
  isPrimary: z.number().int().default(0),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const BackupAisleSchema = z.object({
  id: z.string().min(1),
  storeId: z.string().min(1),
  code: z.string().min(1),
  name: z.string().min(1),
  aisleNumber: z.string().nullable().default(null),
  sortOrder: z.number().int().default(0),
  categoryGroup: z.string().default("other"),
});

export const BackupCanonicalIngredientSchema = z.object({
  id: z.string().min(1),
  canonicalName: z.string().min(1),
  displayName: z.string().min(1),
  category: z.string().default("Other"),
  defaultUnit: z.string().default("each"),
  gramsPerCup: z.number().nullable().default(null),
  gramsPerEach: z.number().nullable().default(null),
  aliasesJson: z.string().default("[]"),
});

export const BackupStoreItemSchema = z.object({
  id: z.string().min(1),
  storeId: z.string().min(1),
  aisleId: z.string().min(1),
  canonicalIngredientId: z.string().min(1),
  productName: z.string().min(1),
  packageLabel: z.string().min(1),
  packageQty: z.number().positive(),
  packageUnit: z.string().min(1),
  priceCents: z.number().int().min(0),
  isPreferred: z.number().int().default(1),
  priceSource: z.enum(["template", "manual", "receipt"]).default("template"),
  receiptAliasesJson: z.string().default("[]"),
  lastPriceUpdatedAt: z.string().min(1),
  notes: z.string().nullable().default(null),
});

export const BackupPantryItemSchema = z.object({
  id: z.string().min(1),
  canonicalIngredientId: z.string().min(1),
  status: z.enum(["in_stock", "running_low", "out_of_stock"]).default("in_stock"),
  location: z
    .enum(["pantry", "fridge", "freezer", "spice_rack", "other"])
    .default("pantry"),
  updatedByUserId: z.string().nullable().default(null),
  updatedAt: z.string().min(1),
  notes: z.string().nullable().default(null),
});

export const BackupRecipeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().default(""),
  servings: z.number().int().positive().default(4),
  prepTimeMinutes: z.number().int().nullable().default(null),
  cookTimeMinutes: z.number().int().nullable().default(null),
  sourceType: z
    .enum(["manual", "url", "social_text", "photo_card", "meal_kit_card"])
    .default("manual"),
  sourceUrl: z.string().nullable().default(null),
  imagePath: z.string().nullable().default(null),
  instructionsJson: z.string().default("[]"),
  tagsJson: z.string().default("[]"),
  createdByUserId: z.string().nullable().default(null),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const BackupRecipeIngredientSchema = z.object({
  id: z.string().min(1),
  recipeId: z.string().min(1),
  canonicalIngredientId: z.string().nullable().default(null),
  rawText: z.string().min(1),
  canonicalNameFallback: z.string().min(1),
  quantity: z.number().nullable().default(null),
  unit: z.string().nullable().default(null),
  prepNote: z.string().nullable().default(null),
  section: z.string().nullable().default(null),
  isOptional: z.number().int().default(0),
  sortOrder: z.number().int().default(0),
});

export const BackupRecipeRatingSchema = z.object({
  id: z.string().min(1),
  recipeId: z.string().min(1),
  userId: z.string().min(1),
  stars: z.number().int().min(1).max(5),
  wouldMakeAgain: z.number().int().default(1),
  notes: z.string().nullable().default(null),
  updatedAt: z.string().min(1),
});

export const BackupMealPlanSchema = z.object({
  id: z.string().min(1),
  weekStartDate: z.string().min(4),
  title: z.string().default(""),
  status: z.enum(["active", "archived"]).default("active"),
  targetBudgetCents: z.number().int().nonnegative().nullable().default(null),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const BackupMealPlanEntrySchema = z.object({
  id: z.string().min(1),
  mealPlanId: z.string().min(1),
  recipeId: z.string().min(1),
  dayOfWeek: z.number().int().min(0).max(6).default(0),
  mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]).default("dinner"),
  servingsOverride: z.number().int().nullable().default(null),
  cookedAt: z.string().nullable().default(null),
  sortOrder: z.number().int().default(0),
});

export const BackupShoppingListSchema = z.object({
  id: z.string().min(1),
  mealPlanId: z.string().nullable().default(null),
  storeId: z.string().min(1),
  status: z.enum(["active", "completed"]).default("active"),
  estimatedCheckoutCents: z.number().int().default(0),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const BackupShoppingListItemSchema = z.object({
  id: z.string().min(1),
  shoppingListId: z.string().min(1),
  canonicalIngredientId: z.string().nullable().default(null),
  storeItemId: z.string().nullable().default(null),
  aisleId: z.string().nullable().default(null),
  displayName: z.string().min(1),
  requiredQtySummary: z.string().default(""),
  packagesToBuy: z.number().int().default(1),
  packageLabel: z.string().default("1 unit"),
  unitPriceCents: z.number().int().default(0),
  lineTotalCents: z.number().int().default(0),
  source: z.enum(["meal_plan", "pantry_low", "manual"]).default("meal_plan"),
  isUnpriced: z.number().int().default(0),
  isChecked: z.number().int().default(0),
  checkedAt: z.string().nullable().default(null),
  checkedByUserId: z.string().nullable().default(null),
  isDismissed: z.number().int().default(0),
  dismissedAt: z.string().nullable().default(null),
  updatedAt: z.string().min(1),
});

export const BackupGroceryTripSchema = z.object({
  id: z.string().min(1),
  storeId: z.string().min(1),
  shoppingListId: z.string().nullable().default(null),
  tripDate: z.string().min(4),
  estimatedTotalCents: z.number().int().nullable().default(null),
  actualTotalCents: z.number().int().min(0),
  receiptImagePath: z.string().nullable().default(null),
  entryMethod: z.enum(["receipt_scan", "manual"]).default("manual"),
  notes: z.string().nullable().default(null),
  createdByUserId: z.string().nullable().default(null),
  createdAt: z.string().min(1),
});

export const BackupGroceryTripItemSchema = z.object({
  id: z.string().min(1),
  tripId: z.string().min(1),
  storeItemId: z.string().nullable().default(null),
  rawReceiptLabel: z.string().min(1),
  quantity: z.number().default(1),
  priceCents: z.number().int().min(0),
  pricingBasis: z.enum(["unit", "per_lb", "per_oz"]).default("unit"),
  unitPriceCents: z.number().int().min(0).nullable().default(null),
  weight: z.number().positive().nullable().default(null),
  priceUpdatedCatalog: z.number().int().default(0),
});

export const BackupUploadEntrySchema = z.object({
  mimeType: z.string().min(1),
  base64: z.string().min(1),
});

export const StowBackupSchema = z.object({
  backupVersion: z.string().regex(/^1\.\d+\.\d+$/, "Unsupported backup version"),
  appVersion: z.string().default("0.1.0"),
  exportedAt: z.string().min(4),
  includesApiKey: z.boolean().default(false),
  data: z.object({
    users: z.array(BackupUserSchema).default([]),
    appSettings: z.array(BackupAppSettingSchema).default([]),
    stores: z.array(BackupStoreSchema).default([]),
    aisles: z.array(BackupAisleSchema).default([]),
    canonicalIngredients: z.array(BackupCanonicalIngredientSchema).default([]),
    storeItems: z.array(BackupStoreItemSchema).default([]),
    pantryItems: z.array(BackupPantryItemSchema).default([]),
    recipes: z.array(BackupRecipeSchema).default([]),
    recipeIngredients: z.array(BackupRecipeIngredientSchema).default([]),
    recipeRatings: z.array(BackupRecipeRatingSchema).default([]),
    mealPlans: z.array(BackupMealPlanSchema).default([]),
    mealPlanEntries: z.array(BackupMealPlanEntrySchema).default([]),
    shoppingLists: z.array(BackupShoppingListSchema).default([]),
    shoppingListItems: z.array(BackupShoppingListItemSchema).default([]),
    groceryTrips: z.array(BackupGroceryTripSchema).default([]),
    groceryTripItems: z.array(BackupGroceryTripItemSchema).default([]),
  }),
  uploads: z.record(z.string(), BackupUploadEntrySchema).default({}),
});

export type StowBackup = z.infer<typeof StowBackupSchema>;
