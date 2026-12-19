import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import {
  aisles,
  canonicalIngredients,
  shoppingListItems,
  storeItems,
} from "@/db/schema";
import { resolveManualItemPricing } from "@/lib/shopping/manual-pricing";
import {
  getOrCreateActiveShoppingList,
  recomputeShoppingListTotal,
  resolveSyncMealPlanId,
  syncShoppingListFromPlan,
} from "@/lib/shopping/sync";
import { getActiveStore } from "@/lib/stores/active";

const PostShoppingListSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("sync"),
    mealPlanId: z.string().min(1).optional(),
  }),
  z.object({
    action: z.literal("add_item"),
    source: z.enum(["manual", "pantry_low"]).default("manual"),
    canonicalIngredientId: z.string().nullable().optional(),
    storeItemId: z.string().nullable().optional(),
    aisleId: z.string().nullable().optional(),
    displayName: z.string().trim().min(1),
    requiredQtySummary: z.string().default(""),
    packagesToBuy: z.number().int().positive().default(1),
    packageLabel: z.string().default("1 unit"),
    unitPriceCents: z.number().int().min(0).default(0),
  }),
]);

export async function GET() {
  const db = getDb();
  const store = getActiveStore(db);
  const activeList = getOrCreateActiveShoppingList(db, store.id);

  const storeAisles = db
    .select()
    .from(aisles)
    .where(eq(aisles.storeId, store.id))
    .orderBy(asc(aisles.sortOrder))
    .all();

  const aisleMap = new Map(storeAisles.map((a) => [a.id, a]));

  const catalogRows = db
    .select({
      item: storeItems,
      canonical: canonicalIngredients,
    })
    .from(storeItems)
    .innerJoin(
      canonicalIngredients,
      eq(storeItems.canonicalIngredientId, canonicalIngredients.id)
    )
    .where(eq(storeItems.storeId, store.id))
    .all()
    .sort((a, b) => {
      if (a.item.isPreferred !== b.item.isPreferred) {
        return b.item.isPreferred - a.item.isPreferred;
      }
      return a.canonical.displayName.localeCompare(b.canonical.displayName);
    });

  const catalogItems = catalogRows.map(({ item, canonical }) => {
    const aisle = aisleMap.get(item.aisleId);
    const parseArray = (raw: string): string[] => {
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed)
          ? parsed.filter((x): x is string => typeof x === "string")
          : [];
      } catch {
        return [];
      }
    };
    return {
      storeItemId: item.id,
      canonicalIngredientId: item.canonicalIngredientId,
      displayName: canonical.displayName,
      canonicalName: canonical.canonicalName,
      productName: item.productName,
      packageLabel: item.packageLabel,
      priceCents: item.priceCents,
      aisleId: item.aisleId,
      aisleName: aisle?.name ?? "Other",
      aliases: parseArray(canonical.aliasesJson),
      receiptAliases: parseArray(item.receiptAliasesJson),
    };
  });

  const items = db
    .select()
    .from(shoppingListItems)
    .where(
      and(
        eq(shoppingListItems.shoppingListId, activeList.id),
        eq(shoppingListItems.isDismissed, 0)
      )
    )
    .all()
    .map((item) => {
      const aisle = item.aisleId ? aisleMap.get(item.aisleId) : null;
      return {
        ...item,
        isUnpriced: item.isUnpriced === 1,
        isChecked: item.isChecked === 1,
        aisleName: aisle?.name ?? (item.isUnpriced ? "Unpriced / Needs Catalog Info" : "Other"),
        aisleNumber: aisle?.aisleNumber ?? null,
        aisleSortOrder: aisle?.sortOrder ?? 9999,
      };
    })
    .sort((a, b) => {
      if (a.aisleSortOrder !== b.aisleSortOrder) {
        return a.aisleSortOrder - b.aisleSortOrder;
      }
      return a.displayName.localeCompare(b.displayName);
    });

  return NextResponse.json({
    shoppingList: activeList,
    store: {
      id: store.id,
      name: store.name,
      location: store.location,
    },
    aisles: storeAisles,
    catalogItems,
    items,
    serverTimestamp: new Date().toISOString(),
  });
}

export async function POST(req: Request) {
  try {
    const body = PostShoppingListSchema.parse(await req.json());
    const db = getDb();
    const store = getActiveStore(db);

    if (body.action === "sync") {
      const resolvedMealPlanId = resolveSyncMealPlanId(
        db,
        store.id,
        body.mealPlanId
      );

      if (!resolvedMealPlanId) {
        return NextResponse.json({
          ok: true,
          synced: false,
          message: "No active meal plan found to sync",
        });
      }

      const result = syncShoppingListFromPlan(db, resolvedMealPlanId, store.id);
      return NextResponse.json({ ok: true, synced: true, ...result });
    }

    const activeList = getOrCreateActiveShoppingList(db, store.id);
    const now = new Date().toISOString();

    const resolved = resolveManualItemPricing(db, store.id, {
      displayName: body.displayName,
      canonicalIngredientId: body.canonicalIngredientId ?? null,
      storeItemId: body.storeItemId ?? null,
      explicitAisleId: body.aisleId || null,
      packageLabel: body.packageLabel,
      unitPriceCents: body.unitPriceCents,
    });

    const existingItems = db
      .select()
      .from(shoppingListItems)
      .where(eq(shoppingListItems.shoppingListId, activeList.id))
      .all();

    const matchesItem = (i: typeof shoppingListItems.$inferSelect) =>
      (resolved.storeItemId && i.storeItemId === resolved.storeItemId) ||
      (resolved.canonicalIngredientId &&
        i.canonicalIngredientId === resolved.canonicalIngredientId) ||
      i.displayName.toLowerCase() === body.displayName.toLowerCase();

    const duplicate = existingItems.find(
      (i) => i.isDismissed === 0 && i.isChecked === 0 && matchesItem(i)
    );

    if (duplicate) {
      return NextResponse.json({ ok: true, item: duplicate, alreadyOnList: true });
    }

    // Clear any dismissed tombstone matching the item being manually re-added
    const dismissedMatches = existingItems.filter(
      (i) => i.isDismissed === 1 && matchesItem(i)
    );
    for (const tombstone of dismissedMatches) {
      db.delete(shoppingListItems).where(eq(shoppingListItems.id, tombstone.id)).run();
    }

    const packagesToBuy = body.packagesToBuy;
    const itemId = crypto.randomUUID();

    db.insert(shoppingListItems)
      .values({
        id: itemId,
        shoppingListId: activeList.id,
        canonicalIngredientId: resolved.canonicalIngredientId,
        storeItemId: resolved.storeItemId,
        aisleId: resolved.aisleId,
        displayName: body.displayName,
        requiredQtySummary:
          body.requiredQtySummary ||
          (body.source === "pantry_low" ? "Restock (Running Low)" : "Manual item"),
        packagesToBuy,
        packageLabel: resolved.packageLabel,
        unitPriceCents: resolved.unitPriceCents,
        lineTotalCents: packagesToBuy * resolved.unitPriceCents,
        source: body.source,
        isUnpriced: resolved.isUnpriced,
        isChecked: 0,
        updatedAt: now,
      })
      .run();

    const total = recomputeShoppingListTotal(db, activeList.id);
    return NextResponse.json(
      {
        ok: true,
        item: db
          .select()
          .from(shoppingListItems)
          .where(eq(shoppingListItems.id, itemId))
          .get(),
        estimatedCheckoutCents: total,
        matchedVia: resolved.matchedVia,
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Shopping list update failed" },
      { status: 400 }
    );
  }
}
