import { sqliteTable, text, integer, real, uniqueIndex, index } from "drizzle-orm/sqlite-core";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    avatarEmoji: text("avatar_emoji").notNull().default("🧑‍🍳"),
    avatarColor: text("avatar_color").notNull().default("#10b981"),
    role: text("role").$type<"leader" | "member">().notNull().default("member"),
    oidcSubject: text("oidc_subject"),
    oidcIssuer: text("oidc_issuer"),
    email: text("email"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("users_oidc_subject_idx").on(table.oidcSubject)]
);

export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const stores = sqliteTable("stores", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  location: text("location").notNull(),
  address: text("address"),
  currency: text("currency").notNull().default("USD"),
  schemaVersion: text("schema_version").notNull().default("1.0.0"),
  sourceTemplate: text("source_template"),
  isPrimary: integer("is_primary").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const aisles = sqliteTable(
  "aisles",
  {
    id: text("id").primaryKey(),
    storeId: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    aisleNumber: text("aisle_number"),
    sortOrder: integer("sort_order").notNull().default(0),
    categoryGroup: text("category_group").notNull().default("other"),
  },
  (table) => [
    uniqueIndex("aisles_store_code_idx").on(table.storeId, table.code),
    index("aisles_store_sort_idx").on(table.storeId, table.sortOrder),
  ]
);

export const canonicalIngredients = sqliteTable("canonical_ingredients", {
  id: text("id").primaryKey(),
  canonicalName: text("canonical_name").notNull().unique(),
  displayName: text("display_name").notNull(),
  category: text("category").notNull().default("Other"),
  defaultUnit: text("default_unit").notNull().default("each"),
  gramsPerCup: real("grams_per_cup"),
  gramsPerEach: real("grams_per_each"),
  aliasesJson: text("aliases_json").notNull().default("[]"),
});

export const storeItems = sqliteTable(
  "store_items",
  {
    id: text("id").primaryKey(),
    storeId: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    aisleId: text("aisle_id")
      .notNull()
      .references(() => aisles.id, { onDelete: "cascade" }),
    canonicalIngredientId: text("canonical_ingredient_id")
      .notNull()
      .references(() => canonicalIngredients.id, { onDelete: "cascade" }),
    productName: text("product_name").notNull(),
    packageLabel: text("package_label").notNull(),
    packageQty: real("package_qty").notNull(),
    packageUnit: text("package_unit").notNull(),
    priceCents: integer("price_cents").notNull(),
    isPreferred: integer("is_preferred").notNull().default(1),
    priceSource: text("price_source")
      .$type<"template" | "manual" | "receipt">()
      .notNull()
      .default("template"),
    receiptAliasesJson: text("receipt_aliases_json").notNull().default("[]"),
    lastPriceUpdatedAt: text("last_price_updated_at").notNull(),
    notes: text("notes"),
  },
  (table) => [
    index("store_items_store_canonical_idx").on(table.storeId, table.canonicalIngredientId),
  ]
);

export const pantryItems = sqliteTable("pantry_items", {
  id: text("id").primaryKey(),
  canonicalIngredientId: text("canonical_ingredient_id")
    .notNull()
    .unique()
    .references(() => canonicalIngredients.id, { onDelete: "cascade" }),
  status: text("status")
    .$type<"in_stock" | "running_low" | "out_of_stock">()
    .notNull()
    .default("in_stock"),
  location: text("location")
    .$type<"pantry" | "fridge" | "freezer" | "spice_rack" | "other">()
    .notNull()
    .default("pantry"),
  updatedByUserId: text("updated_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  updatedAt: text("updated_at").notNull(),
  notes: text("notes"),
});

export const recipes = sqliteTable("recipes", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  servings: integer("servings").notNull().default(4),
  prepTimeMinutes: integer("prep_time_minutes"),
  cookTimeMinutes: integer("cook_time_minutes"),
  sourceType: text("source_type")
    .$type<"manual" | "url" | "social_text" | "photo_card" | "meal_kit_card">()
    .notNull()
    .default("manual"),
  sourceUrl: text("source_url"),
  imagePath: text("image_path"),
  instructionsJson: text("instructions_json").notNull().default("[]"),
  tagsJson: text("tags_json").notNull().default("[]"),
  createdByUserId: text("created_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const recipeIngredients = sqliteTable(
  "recipe_ingredients",
  {
    id: text("id").primaryKey(),
    recipeId: text("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    canonicalIngredientId: text("canonical_ingredient_id").references(
      () => canonicalIngredients.id,
      { onDelete: "set null" }
    ),
    rawText: text("raw_text").notNull(),
    canonicalNameFallback: text("canonical_name_fallback").notNull(),
    quantity: real("quantity"),
    unit: text("unit"),
    prepNote: text("prep_note"),
    section: text("section"),
    isOptional: integer("is_optional").notNull().default(0),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [index("recipe_ingredients_recipe_idx").on(table.recipeId, table.sortOrder)]
);

export const recipeRatings = sqliteTable(
  "recipe_ratings",
  {
    id: text("id").primaryKey(),
    recipeId: text("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    stars: integer("stars").notNull(),
    wouldMakeAgain: integer("would_make_again").notNull().default(1),
    notes: text("notes"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [uniqueIndex("recipe_ratings_recipe_user_idx").on(table.recipeId, table.userId)]
);

export const mealPlans = sqliteTable("meal_plans", {
  id: text("id").primaryKey(),
  weekStartDate: text("week_start_date").notNull().unique(),
  title: text("title").notNull().default(""),
  status: text("status").$type<"active" | "archived">().notNull().default("active"),
  targetBudgetCents: integer("target_budget_cents"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const mealPlanEntries = sqliteTable(
  "meal_plan_entries",
  {
    id: text("id").primaryKey(),
    mealPlanId: text("meal_plan_id")
      .notNull()
      .references(() => mealPlans.id, { onDelete: "cascade" }),
    recipeId: text("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    dayOfWeek: integer("day_of_week").notNull().default(0),
    mealSlot: text("meal_slot")
      .$type<"breakfast" | "lunch" | "dinner" | "snack">()
      .notNull()
      .default("dinner"),
    servingsOverride: integer("servings_override"),
    cookedAt: text("cooked_at"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [index("meal_plan_entries_plan_idx").on(table.mealPlanId, table.dayOfWeek)]
);

export const shoppingLists = sqliteTable("shopping_lists", {
  id: text("id").primaryKey(),
  mealPlanId: text("meal_plan_id").references(() => mealPlans.id, {
    onDelete: "set null",
  }),
  storeId: text("store_id")
    .notNull()
    .references(() => stores.id, { onDelete: "cascade" }),
  status: text("status").$type<"active" | "completed">().notNull().default("active"),
  estimatedCheckoutCents: integer("estimated_checkout_cents").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const shoppingListItems = sqliteTable(
  "shopping_list_items",
  {
    id: text("id").primaryKey(),
    shoppingListId: text("shopping_list_id")
      .notNull()
      .references(() => shoppingLists.id, { onDelete: "cascade" }),
    canonicalIngredientId: text("canonical_ingredient_id").references(
      () => canonicalIngredients.id,
      { onDelete: "set null" }
    ),
    storeItemId: text("store_item_id").references(() => storeItems.id, {
      onDelete: "set null",
    }),
    aisleId: text("aisle_id").references(() => aisles.id, { onDelete: "set null" }),
    displayName: text("display_name").notNull(),
    requiredQtySummary: text("required_qty_summary").notNull().default(""),
    packagesToBuy: integer("packages_to_buy").notNull().default(1),
    packageLabel: text("package_label").notNull().default("1 unit"),
    unitPriceCents: integer("unit_price_cents").notNull().default(0),
    lineTotalCents: integer("line_total_cents").notNull().default(0),
    source: text("source")
      .$type<"meal_plan" | "pantry_low" | "manual">()
      .notNull()
      .default("meal_plan"),
    isUnpriced: integer("is_unpriced").notNull().default(0),
    isChecked: integer("is_checked").notNull().default(0),
    checkedAt: text("checked_at"),
    checkedByUserId: text("checked_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    isDismissed: integer("is_dismissed").notNull().default(0),
    dismissedAt: text("dismissed_at"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("shopping_list_items_list_idx").on(table.shoppingListId)]
);

export const groceryTrips = sqliteTable("grocery_trips", {
  id: text("id").primaryKey(),
  storeId: text("store_id")
    .notNull()
    .references(() => stores.id, { onDelete: "cascade" }),
  shoppingListId: text("shopping_list_id").references(() => shoppingLists.id, {
    onDelete: "set null",
  }),
  tripDate: text("trip_date").notNull(),
  estimatedTotalCents: integer("estimated_total_cents"),
  actualTotalCents: integer("actual_total_cents").notNull(),
  receiptImagePath: text("receipt_image_path"),
  entryMethod: text("entry_method")
    .$type<"receipt_scan" | "manual">()
    .notNull()
    .default("manual"),
  notes: text("notes"),
  createdByUserId: text("created_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: text("created_at").notNull(),
});

export const groceryTripItems = sqliteTable(
  "grocery_trip_items",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => groceryTrips.id, { onDelete: "cascade" }),
    storeItemId: text("store_item_id").references(() => storeItems.id, {
      onDelete: "set null",
    }),
    rawReceiptLabel: text("raw_receipt_label").notNull(),
    quantity: real("quantity").notNull().default(1),
    priceCents: integer("price_cents").notNull(),
    pricingBasis: text("pricing_basis")
      .$type<"unit" | "per_lb" | "per_oz">()
      .notNull()
      .default("unit"),
    unitPriceCents: integer("unit_price_cents"),
    weight: real("weight"),
    priceUpdatedCatalog: integer("price_updated_catalog").notNull().default(0),
  },
  (table) => [index("grocery_trip_items_trip_idx").on(table.tripId)]
);
