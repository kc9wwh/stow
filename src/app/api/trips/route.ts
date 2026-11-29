import crypto from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import {
  groceryTripItems,
  groceryTrips,
  shoppingLists,
  storeItems,
  stores,
} from "@/db/schema";
import { normalizeReceiptLabel } from "@/lib/receipts/matcher";
import { getActiveStore } from "@/lib/stores/active";
import { saveBase64Upload } from "@/lib/uploads";

const CreateTripSchema = z.object({
  storeId: z.string().optional(),
  shoppingListId: z.string().nullable().optional(),
  tripDate: z.string().min(4),
  estimatedTotalCents: z.number().int().min(0).nullable().optional(),
  actualTotalCents: z.number().int().min(0),
  entryMethod: z.enum(["receipt_scan", "manual"]).default("manual"),
  notes: z.string().nullable().optional(),
  userId: z.string().nullable().optional(),
  receiptImageBase64: z.string().nullable().optional(),
  receiptImageMimeType: z.string().optional(),
  markListCompleted: z.boolean().default(false),
  lineItems: z
    .array(
      z.object({
        storeItemId: z.string().nullable().optional(),
        rawReceiptLabel: z.string().trim().min(1),
        quantity: z.number().positive().default(1),
        priceCents: z.number().int().min(0),
        updateCatalogPrice: z.boolean().default(true),
        learnAlias: z.boolean().default(true),
      })
    )
    .default([]),
});

export async function GET() {
  const db = getDb();
  const trips = db
    .select({
      trip: groceryTrips,
      store: stores,
    })
    .from(groceryTrips)
    .innerJoin(stores, eq(groceryTrips.storeId, stores.id))
    .orderBy(desc(groceryTrips.tripDate), desc(groceryTrips.createdAt))
    .all();

  const enriched = trips.map(({ trip, store }) => {
    const items = db
      .select()
      .from(groceryTripItems)
      .where(eq(groceryTripItems.tripId, trip.id))
      .all();

    return {
      ...trip,
      storeName: store.name,
      storeLocation: store.location,
      items,
    };
  });

  return NextResponse.json({ trips: enriched });
}

export async function POST(req: Request) {
  try {
    const body = CreateTripSchema.parse(await req.json());
    const db = getDb();
    const store = body.storeId
      ? db.select().from(stores).where(eq(stores.id, body.storeId)).get() ?? getActiveStore(db)
      : getActiveStore(db);

    const now = new Date().toISOString();
    let receiptImagePath: string | null = null;
    if (body.receiptImageBase64) {
      receiptImagePath = saveBase64Upload(
        body.receiptImageBase64,
        body.receiptImageMimeType ?? "image/jpeg"
      );
    }

    const tripId = crypto.randomUUID();
    let updatedPricesCount = 0;
    let learnedAliasesCount = 0;

    db.transaction((tx) => {
      tx.insert(groceryTrips)
        .values({
          id: tripId,
          storeId: store.id,
          shoppingListId: body.shoppingListId ?? null,
          tripDate: body.tripDate,
          estimatedTotalCents: body.estimatedTotalCents ?? null,
          actualTotalCents: body.actualTotalCents,
          receiptImagePath,
          entryMethod: body.entryMethod,
          notes: body.notes ?? null,
          createdByUserId: body.userId ?? null,
          createdAt: now,
        })
        .run();

      for (const line of body.lineItems) {
        let didUpdatePrice = 0;

        if (line.storeItemId) {
          const catalogItem = tx
            .select()
            .from(storeItems)
            .where(eq(storeItems.id, line.storeItemId))
            .get();

          if (catalogItem) {
            const patch: Record<string, unknown> = {};

            if (line.updateCatalogPrice) {
              patch.priceCents = line.priceCents;
              patch.priceSource = "receipt";
              patch.lastPriceUpdatedAt = now;
              didUpdatePrice = 1;
              updatedPricesCount++;
            }

            if (line.learnAlias && line.rawReceiptLabel.trim()) {
              const normAlias = normalizeReceiptLabel(line.rawReceiptLabel);
              let existingAliases: string[] = [];
              try {
                existingAliases = JSON.parse(catalogItem.receiptAliasesJson);
                if (!Array.isArray(existingAliases)) existingAliases = [];
              } catch {
                existingAliases = [];
              }
              if (!existingAliases.includes(normAlias)) {
                existingAliases.push(normAlias);
                patch.receiptAliasesJson = JSON.stringify(existingAliases);
                learnedAliasesCount++;
              }
            }

            if (Object.keys(patch).length > 0) {
              tx.update(storeItems)
                .set(patch)
                .where(eq(storeItems.id, catalogItem.id))
                .run();
            }
          }
        }

        tx.insert(groceryTripItems)
          .values({
            id: crypto.randomUUID(),
            tripId,
            storeItemId: line.storeItemId ?? null,
            rawReceiptLabel: line.rawReceiptLabel,
            quantity: line.quantity,
            priceCents: line.priceCents,
            priceUpdatedCatalog: didUpdatePrice,
          })
          .run();
      }

      if (body.markListCompleted && body.shoppingListId) {
        tx.update(shoppingLists)
          .set({ status: "completed", updatedAt: now })
          .where(eq(shoppingLists.id, body.shoppingListId))
          .run();
      }
    });

    return NextResponse.json(
      {
        ok: true,
        tripId,
        updatedPricesCount,
        learnedAliasesCount,
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to log grocery trip" },
      { status: 400 }
    );
  }
}
