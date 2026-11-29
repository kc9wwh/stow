import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { aisles, canonicalIngredients, storeItems, stores } from "@/db/schema";
import { getActiveStore } from "@/lib/stores/active";
import { loadBundledStoreTemplates } from "@/lib/stores/loader";

export async function GET() {
  const db = getDb();
  const activeStore = getActiveStore(db);
  const allStores = db.select().from(stores).orderBy(asc(stores.name)).all();

  const activeAisles = db
    .select()
    .from(aisles)
    .where(eq(aisles.storeId, activeStore.id))
    .orderBy(asc(aisles.sortOrder))
    .all();

  const activeItems = db
    .select({
      item: storeItems,
      canonical: canonicalIngredients,
      aisle: aisles,
    })
    .from(storeItems)
    .innerJoin(
      canonicalIngredients,
      eq(storeItems.canonicalIngredientId, canonicalIngredients.id)
    )
    .innerJoin(aisles, eq(storeItems.aisleId, aisles.id))
    .where(eq(storeItems.storeId, activeStore.id))
    .orderBy(asc(aisles.sortOrder), asc(canonicalIngredients.displayName))
    .all();

  const bundled = loadBundledStoreTemplates().map((t) => ({
    filename: t.filename,
    slug: t.slug,
    name: t.name,
    location: t.location,
    itemCount: t.itemCount,
    aisleCount: t.aisleCount,
  }));

  return NextResponse.json({
    activeStore,
    stores: allStores,
    aisles: activeAisles,
    items: activeItems.map(({ item, canonical, aisle }) => ({
      id: item.id,
      storeId: item.storeId,
      aisleId: item.aisleId,
      aisleName: aisle.name,
      aisleNumber: aisle.aisleNumber,
      canonicalIngredientId: item.canonicalIngredientId,
      canonicalName: canonical.canonicalName,
      displayName: canonical.displayName,
      category: canonical.category,
      productName: item.productName,
      packageLabel: item.packageLabel,
      packageQty: item.packageQty,
      packageUnit: item.packageUnit,
      priceCents: item.priceCents,
      priceSource: item.priceSource,
      receiptAliases: (() => {
        try {
          return JSON.parse(item.receiptAliasesJson);
        } catch {
          return [];
        }
      })(),
      lastPriceUpdatedAt: item.lastPriceUpdatedAt,
    })),
    bundledTemplates: bundled,
  });
}
