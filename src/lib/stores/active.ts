import { asc, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import { aisles, appSettings, storeItems, stores } from "@/db/schema";

export function getActiveStore(db: BetterSQLite3Database<typeof schema>) {
  const setting = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, "primary_store_id"))
    .get();

  if (setting?.value) {
    const bySetting = db
      .select()
      .from(stores)
      .where(eq(stores.id, setting.value))
      .get();
    if (bySetting) return bySetting;
  }

  const byFlag = db.select().from(stores).where(eq(stores.isPrimary, 1)).get();
  if (byFlag) return byFlag;

  const first = db.select().from(stores).orderBy(asc(stores.createdAt)).limit(1).get();
  if (!first) {
    throw new Error("No store found in database");
  }
  return first;
}

export function getStoreWithCatalog(
  db: BetterSQLite3Database<typeof schema>,
  storeId: string
) {
  const store = db.select().from(stores).where(eq(stores.id, storeId)).get();
  if (!store) return null;

  const storeAisles = db
    .select()
    .from(aisles)
    .where(eq(aisles.storeId, storeId))
    .orderBy(asc(aisles.sortOrder))
    .all();

  const items = db
    .select()
    .from(storeItems)
    .where(eq(storeItems.storeId, storeId))
    .all();

  return { store, aisles: storeAisles, items };
}
