import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { appSettings, stores } from "@/db/schema";

const PatchStoreSchema = z.object({
  setPrimary: z.boolean().optional(),
  name: z.string().min(1).optional(),
  location: z.string().min(1).optional(),
  address: z.string().nullable().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = PatchStoreSchema.parse(await req.json());
    const db = getDb();

    const existing = db.select().from(stores).where(eq(stores.id, id)).get();
    if (!existing) {
      return NextResponse.json({ error: "Store not found" }, { status: 404 });
    }

    const now = new Date().toISOString();
    db.transaction((tx) => {
      if (body.setPrimary) {
        tx.update(stores).set({ isPrimary: 0, updatedAt: now }).run();
        tx.insert(appSettings)
          .values({ key: "primary_store_id", value: id, updatedAt: now })
          .onConflictDoUpdate({
            target: appSettings.key,
            set: { value: id, updatedAt: now },
          })
          .run();
      }

      tx.update(stores)
        .set({
          name: body.name ?? existing.name,
          location: body.location ?? existing.location,
          address: body.address !== undefined ? body.address : existing.address,
          isPrimary: body.setPrimary ? 1 : existing.isPrimary,
          updatedAt: now,
        })
        .where(eq(stores.id, id))
        .run();
    });

    return NextResponse.json({
      store: db.select().from(stores).where(eq(stores.id, id)).get(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update store" },
      { status: 400 }
    );
  }
}
