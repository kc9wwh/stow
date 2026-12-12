import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { mealPlanEntries, mealPlans } from "@/db/schema";
import {
  getWeekStartIso,
  isValidIsoDate,
  translateDayOfWeekOffset,
} from "@/lib/format";
import { getWeekStartDaySetting } from "@/lib/settings/week-start";

const CopyPlanSchema = z.object({
  targetWeekStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  onlyEntryId: z.string().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: sourcePlanId } = await context.params;
    const body = CopyPlanSchema.parse(await req.json());
    const db = getDb();
    const now = new Date().toISOString();

    const targetWeekStartDate = isValidIsoDate(body.targetWeekStartDate)
      ? body.targetWeekStartDate
      : getWeekStartIso(getWeekStartDaySetting(db), 0);

    const sourcePlan = db
      .select()
      .from(mealPlans)
      .where(eq(mealPlans.id, sourcePlanId))
      .get();

    const sourceEntries = db
      .select()
      .from(mealPlanEntries)
      .where(eq(mealPlanEntries.mealPlanId, sourcePlanId))
      .all();

    const entriesToCopy = body.onlyEntryId
      ? sourceEntries.filter((e) => e.id === body.onlyEntryId)
      : sourceEntries;

    if (entriesToCopy.length === 0) {
      return NextResponse.json({ error: "No meals found to copy" }, { status: 404 });
    }

    const targetPlanId = db.transaction((tx) => {
      let targetPlan = tx
        .select()
        .from(mealPlans)
        .where(eq(mealPlans.weekStartDate, targetWeekStartDate))
        .get();

      if (!targetPlan) {
        const pid = crypto.randomUUID();
        tx.insert(mealPlans)
          .values({
            id: pid,
            weekStartDate: targetWeekStartDate,
            title: `Week of ${targetWeekStartDate}`,
            status: "active",
            createdAt: now,
            updatedAt: now,
          })
          .run();
        targetPlan = tx.select().from(mealPlans).where(eq(mealPlans.id, pid)).get()!;
      }

      for (const e of entriesToCopy) {
        const mappedDayOfWeek = sourcePlan
          ? translateDayOfWeekOffset(
              e.dayOfWeek,
              sourcePlan.weekStartDate,
              targetPlan.weekStartDate
            )
          : e.dayOfWeek;

        tx.insert(mealPlanEntries)
          .values({
            id: crypto.randomUUID(),
            mealPlanId: targetPlan.id,
            recipeId: e.recipeId,
            dayOfWeek: mappedDayOfWeek,
            mealSlot: e.mealSlot,
            servingsOverride: e.servingsOverride,
            cookedAt: null,
            sortOrder: e.sortOrder,
          })
          .run();
      }

      return targetPlan.id;
    });

    return NextResponse.json({
      ok: true,
      targetPlanId,
      copiedCount: entriesToCopy.length,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to copy meal plan" },
      { status: 400 }
    );
  }
}
