import type Database from "better-sqlite3";

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    avatar_emoji TEXT NOT NULL DEFAULT '🧑‍🍳',
    avatar_color TEXT NOT NULL DEFAULT '#10b981',
    role TEXT NOT NULL DEFAULT 'member',
    oidc_subject TEXT,
    oidc_issuer TEXT,
    email TEXT,
    created_at TEXT NOT NULL
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_oidc_subject_idx ON users(oidc_subject);`,

  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS stores (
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
  );`,

  `CREATE TABLE IF NOT EXISTS aisles (
    id TEXT PRIMARY KEY NOT NULL,
    store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    aisle_number TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    category_group TEXT NOT NULL DEFAULT 'other'
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS aisles_store_code_idx ON aisles(store_id, code);`,
  `CREATE INDEX IF NOT EXISTS aisles_store_sort_idx ON aisles(store_id, sort_order);`,

  `CREATE TABLE IF NOT EXISTS canonical_ingredients (
    id TEXT PRIMARY KEY NOT NULL,
    canonical_name TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Other',
    default_unit TEXT NOT NULL DEFAULT 'each',
    grams_per_cup REAL,
    grams_per_each REAL,
    aliases_json TEXT NOT NULL DEFAULT '[]'
  );`,

  `CREATE TABLE IF NOT EXISTS store_items (
    id TEXT PRIMARY KEY NOT NULL,
    store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    aisle_id TEXT NOT NULL REFERENCES aisles(id) ON DELETE CASCADE,
    canonical_ingredient_id TEXT NOT NULL REFERENCES canonical_ingredients(id) ON DELETE CASCADE,
    product_name TEXT NOT NULL,
    package_label TEXT NOT NULL,
    package_qty REAL NOT NULL,
    package_unit TEXT NOT NULL,
    price_cents INTEGER NOT NULL,
    is_preferred INTEGER NOT NULL DEFAULT 1,
    price_source TEXT NOT NULL DEFAULT 'template',
    receipt_aliases_json TEXT NOT NULL DEFAULT '[]',
    last_price_updated_at TEXT NOT NULL,
    notes TEXT
  );`,
  `CREATE INDEX IF NOT EXISTS store_items_store_canonical_idx ON store_items(store_id, canonical_ingredient_id);`,

  `CREATE TABLE IF NOT EXISTS pantry_items (
    id TEXT PRIMARY KEY NOT NULL,
    canonical_ingredient_id TEXT NOT NULL UNIQUE REFERENCES canonical_ingredients(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'in_stock',
    location TEXT NOT NULL DEFAULT 'pantry',
    updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL,
    notes TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS recipes (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    servings INTEGER NOT NULL DEFAULT 4,
    prep_time_minutes INTEGER,
    cook_time_minutes INTEGER,
    source_type TEXT NOT NULL DEFAULT 'manual',
    source_url TEXT,
    image_path TEXT,
    instructions_json TEXT NOT NULL DEFAULT '[]',
    tags_json TEXT NOT NULL DEFAULT '[]',
    created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS recipe_ingredients (
    id TEXT PRIMARY KEY NOT NULL,
    recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    canonical_ingredient_id TEXT REFERENCES canonical_ingredients(id) ON DELETE SET NULL,
    raw_text TEXT NOT NULL,
    canonical_name_fallback TEXT NOT NULL,
    quantity REAL,
    unit TEXT,
    prep_note TEXT,
    section TEXT,
    is_optional INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0
  );`,
  `CREATE INDEX IF NOT EXISTS recipe_ingredients_recipe_idx ON recipe_ingredients(recipe_id, sort_order);`,

  `CREATE TABLE IF NOT EXISTS recipe_ratings (
    id TEXT PRIMARY KEY NOT NULL,
    recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    stars INTEGER NOT NULL,
    would_make_again INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    updated_at TEXT NOT NULL
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS recipe_ratings_recipe_user_idx ON recipe_ratings(recipe_id, user_id);`,

  `CREATE TABLE IF NOT EXISTS meal_plans (
    id TEXT PRIMARY KEY NOT NULL,
    week_start_date TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    target_budget_cents INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS meal_plan_entries (
    id TEXT PRIMARY KEY NOT NULL,
    meal_plan_id TEXT NOT NULL REFERENCES meal_plans(id) ON DELETE CASCADE,
    recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    day_of_week INTEGER NOT NULL DEFAULT 0,
    meal_slot TEXT NOT NULL DEFAULT 'dinner',
    servings_override INTEGER,
    cooked_at TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0
  );`,
  `CREATE INDEX IF NOT EXISTS meal_plan_entries_plan_idx ON meal_plan_entries(meal_plan_id, day_of_week);`,

  `CREATE TABLE IF NOT EXISTS shopping_lists (
    id TEXT PRIMARY KEY NOT NULL,
    meal_plan_id TEXT REFERENCES meal_plans(id) ON DELETE SET NULL,
    store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'active',
    estimated_checkout_cents INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS shopping_list_items (
    id TEXT PRIMARY KEY NOT NULL,
    shopping_list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
    canonical_ingredient_id TEXT REFERENCES canonical_ingredients(id) ON DELETE SET NULL,
    store_item_id TEXT REFERENCES store_items(id) ON DELETE SET NULL,
    aisle_id TEXT REFERENCES aisles(id) ON DELETE SET NULL,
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
    checked_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    is_dismissed INTEGER NOT NULL DEFAULT 0,
    dismissed_at TEXT,
    updated_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS shopping_list_items_list_idx ON shopping_list_items(shopping_list_id);`,

  `CREATE TABLE IF NOT EXISTS grocery_trips (
    id TEXT PRIMARY KEY NOT NULL,
    store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    shopping_list_id TEXT REFERENCES shopping_lists(id) ON DELETE SET NULL,
    trip_date TEXT NOT NULL,
    estimated_total_cents INTEGER,
    actual_total_cents INTEGER NOT NULL,
    receipt_image_path TEXT,
    entry_method TEXT NOT NULL DEFAULT 'manual',
    notes TEXT,
    created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS grocery_trip_items (
    id TEXT PRIMARY KEY NOT NULL,
    trip_id TEXT NOT NULL REFERENCES grocery_trips(id) ON DELETE CASCADE,
    store_item_id TEXT REFERENCES store_items(id) ON DELETE SET NULL,
    raw_receipt_label TEXT NOT NULL,
    quantity REAL NOT NULL DEFAULT 1,
    price_cents INTEGER NOT NULL,
    pricing_basis TEXT NOT NULL DEFAULT 'unit',
    unit_price_cents INTEGER,
    weight REAL,
    price_updated_catalog INTEGER NOT NULL DEFAULT 0
  );`,
  `CREATE INDEX IF NOT EXISTS grocery_trip_items_trip_idx ON grocery_trip_items(trip_id);`,
];

export function runMigrations(sqlite: Database.Database): void {
  sqlite.exec("BEGIN");
  try {
    for (const stmt of SCHEMA_STATEMENTS) {
      sqlite.exec(stmt);
    }

    // Additive safety guard for existing DBs missing new columns
    const storeItemCols = sqlite
      .prepare("PRAGMA table_info(store_items)")
      .all() as Array<{ name: string }>;
    if (!storeItemCols.some((c) => c.name === "receipt_aliases_json")) {
      sqlite.exec(
        "ALTER TABLE store_items ADD COLUMN receipt_aliases_json TEXT NOT NULL DEFAULT '[]';"
      );
    }

    const shopItemCols = sqlite
      .prepare("PRAGMA table_info(shopping_list_items)")
      .all() as Array<{ name: string }>;
    if (!shopItemCols.some((c) => c.name === "is_unpriced")) {
      sqlite.exec(
        "ALTER TABLE shopping_list_items ADD COLUMN is_unpriced INTEGER NOT NULL DEFAULT 0;"
      );
    }
    if (!shopItemCols.some((c) => c.name === "is_dismissed")) {
      sqlite.exec(
        "ALTER TABLE shopping_list_items ADD COLUMN is_dismissed INTEGER NOT NULL DEFAULT 0;"
      );
    }
    if (!shopItemCols.some((c) => c.name === "dismissed_at")) {
      sqlite.exec(
        "ALTER TABLE shopping_list_items ADD COLUMN dismissed_at TEXT;"
      );
    }

    const recipeIngCols = sqlite
      .prepare("PRAGMA table_info(recipe_ingredients)")
      .all() as Array<{ name: string }>;
    if (!recipeIngCols.some((c) => c.name === "section")) {
      sqlite.exec("ALTER TABLE recipe_ingredients ADD COLUMN section TEXT;");
    }

    const tripItemCols = sqlite
      .prepare("PRAGMA table_info(grocery_trip_items)")
      .all() as Array<{ name: string }>;
    if (!tripItemCols.some((c) => c.name === "pricing_basis")) {
      sqlite.exec(
        "ALTER TABLE grocery_trip_items ADD COLUMN pricing_basis TEXT NOT NULL DEFAULT 'unit';"
      );
    }
    if (!tripItemCols.some((c) => c.name === "unit_price_cents")) {
      sqlite.exec(
        "ALTER TABLE grocery_trip_items ADD COLUMN unit_price_cents INTEGER;"
      );
    }
    if (!tripItemCols.some((c) => c.name === "weight")) {
      sqlite.exec(
        "ALTER TABLE grocery_trip_items ADD COLUMN weight REAL;"
      );
    }

    const mealPlanCols = sqlite
      .prepare("PRAGMA table_info(meal_plans)")
      .all() as Array<{ name: string }>;
    if (!mealPlanCols.some((c) => c.name === "target_budget_cents")) {
      sqlite.exec(
        "ALTER TABLE meal_plans ADD COLUMN target_budget_cents INTEGER;"
      );
    }

    sqlite.exec("COMMIT");
  } catch (error) {
    sqlite.exec("ROLLBACK");
    throw error;
  }
}
