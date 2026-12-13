import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import {
  groceryTripItems,
  groceryTrips,
  stores,
} from "@/db/schema";
import { recordGroceryTrip } from "@/lib/receipts/trips";
import { getActiveStore } from "@/lib/stores/active";
import { STORE_UNITS } from "@/lib/stores/schema";
import { saveBase64Upload } from "@/lib/uploads";

const CreateCatalogItemSchema = z.object({
  productName: z.string().trim().min(1),
  canonicalName: z.string().trim().min(1).optional(),
  aisleId: z.string().min(1),
  packageLabel: z.string().trim().min(1).optional(),
  packageQty: z.number().positive().optional(),
  packageUnit: z.enum(STORE_UNITS).optional(),
});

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
        pricingBasis: z.enum(["unit", "per_lb", "per_oz"]).default("unit"),
        unitPriceCents: z.number().int().min(0).nullable().optional(),
        weight: z.number().positive().nullable().optional(),
        updateCatalogPrice: z.boolean().default(true),
        learnAlias: z.boolean().default(true),
        createCatalogItem: CreateCatalogItemSchema.nullable().optional(),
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

    let receiptImagePath: string | null = null;
    if (body.receiptImageBase64) {
      receiptImagePath = saveBase64Upload(
        body.receiptImageBase64,
        body.receiptImageMimeType ?? "image/jpeg"
      );
    }

    const result = recordGroceryTrip(db, {
      storeId: store.id,
      shoppingListId: body.shoppingListId ?? null,
      tripDate: body.tripDate,
      estimatedTotalCents: body.estimatedTotalCents ?? null,
      actualTotalCents: body.actualTotalCents,
      receiptImagePath,
      entryMethod: body.entryMethod,
      notes: body.notes ?? null,
      userId: body.userId ?? null,
      markListCompleted: body.markListCompleted,
      lineItems: body.lineItems,
    });

    return NextResponse.json(
      {
        ok: true,
        ...result,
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
