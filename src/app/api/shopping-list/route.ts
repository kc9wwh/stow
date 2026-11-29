import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import {
  aisles,
  mealPlans,
  shoppingListItems,
  shoppingLists,
  storeItems,
} from "@/db/schema";
import {
  recomputeShoppingListTotal,
  syncShoppingListFromPlan,
} from "@/lib/shopping/sync";
import { getActiveStore } from "@/lib/stores/active";

const PostShoppingListSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("sync"),
    mealPlanId: z.string().min(1),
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

function getOrCreateActiveList(db: ReturnType<typeof getDb>, storeId: string) {
  let activeList = db
    .select()
    .from(shoppingLists)
    .where(and(eq(shoppingLists.storeId, storeId), eq(shoppingLists.status, "active")))
    .get();

  if (!activeList) {
    const now = new Date().toISOString();
    const currentPlan = db
      .select()
      .from(mealPlans)
      .where(eq(mealPlans.status, "active"))
      .orderBy(asc(mealPlans.weekStartDate))
      .limit(1)
      .get();

    const id = crypto.randomUUID();
    db.insert(shoppingLists)
      .values({
        id,
        mealPlanId: currentPlan?.id ?? null,
        storeId,
        status: "active",
        estimatedCheckoutCents: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    if (currentPlan) {
      syncShoppingListFromPlan(db, currentPlan.id, storeId);
    }

    activeList = db
      .select()
      .from(shoppingLists)
      .where(eq(shoppingLists.id, id))
      .get()!;
  }

  return activeList;
}

export async function GET() {
  const db = getDb();
  const store = getActiveStore(db);
  const activeList = getOrCreateActiveList(db, store.id);

  const storeAisles = db
    .select()
    .from(aisles)
    .where(eq(aisles.storeId, store.id))
    .orderBy(asc(aisles.sortOrder))
    .all();

  const aisleMap = new Map(storeAisles.map((a) => [a.id, a]));

  const items = db
    .select()
    .from(shoppingListItems)
    .where(eq(shoppingListItems.shoppingListId, activeList.id))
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
      const result = syncShoppingListFromPlan(db, body.mealPlanId, store.id);
      return NextResponse.json({ ok: true, ...result });
    }

    const activeList = getOrCreateActiveList(db, store.id);
    const now = new Date().toISOString();

    let resolvedStoreItem = body.storeItemId
      ? db.select().from(storeItems).where(eq(storeItems.id, body.storeItemId)).get()
      : null;

    if (!resolvedStoreItem && body.canonicalIngredientId) {
      resolvedStoreItem = db
        .select()
        .from(storeItems)
        .where(
          and(
            eq(storeItems.storeId, store.id),
            eq(storeItems.canonicalIngredientId, body.canonicalIngredientId)
          )
        )
        .get();
    }

    const existingItems = db
      .select()
      .from(shoppingListItems)
      .where(eq(shoppingListItems.shoppingListId, activeList.id))
      .all();

    const duplicate = existingItems.find(
      (i) =>
        i.isChecked === 0 &&
        ((body.canonicalIngredientId &&
          i.canonicalIngredientId === body.canonicalIngredientId) ||
          i.displayName.toLowerCase() === body.displayName.toLowerCase())
    );

    if (duplicate) {
      return NextResponse.json({ ok: true, item: duplicate, alreadyOnList: true });
    }

    const unitPriceCents = resolvedStoreItem?.priceCents ?? body.unitPriceCents;
    const packagesToBuy = body.packagesToBuy;
    const itemId = crypto.randomUUID();

    db.insert(shoppingListItems)
      .values({
        id: itemId,
        shoppingListId: activeList.id,
        canonicalIngredientId: body.canonicalIngredientId ?? null,
        storeItemId: resolvedStoreItem?.id ?? body.storeItemId ?? null,
        aisleId: resolvedStoreItem?.aisleId ?? body.aisleId ?? null,
        displayName: body.displayName,
        requiredQtySummary:
          body.requiredQtySummary ||
          (body.source === "pantry_low" ? "Restock (Running Low)" : "Manual item"),
        packagesToBuy,
        packageLabel: resolvedStoreItem?.packageLabel ?? body.packageLabel,
        unitPriceCents,
        lineTotalCents: packagesToBuy * unitPriceCents,
        source: body.source,
        isUnpriced: 0,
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
