import { and, asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { aisles } from "@/db/schema";

const UpdateAislesSchema = z.object({
  aisles: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1).optional(),
      aisleNumber: z.string().nullable().optional(),
      sortOrder: z.number().int(),
    })
  ),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: storeId } = await context.params;
    const body = UpdateAislesSchema.parse(await req.json());
    const db = getDb();

    db.transaction((tx) => {
      for (const a of body.aisles) {
        const patch: Record<string, unknown> = { sortOrder: a.sortOrder };
        if (a.name !== undefined) patch.name = a.name;
        if (a.aisleNumber !== undefined) patch.aisleNumber = a.aisleNumber;

        tx.update(aisles)
          .set(patch)
          .where(and(eq(aisles.id, a.id), eq(aisles.storeId, storeId)))
          .run();
      }
    });

    const updated = db
      .select()
      .from(aisles)
      .where(eq(aisles.storeId, storeId))
      .orderBy(asc(aisles.sortOrder))
      .all();

    return NextResponse.json({ aisles: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update aisles" },
      { status: 400 }
    );
  }
}
