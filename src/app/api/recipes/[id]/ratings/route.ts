import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { recipeRatings, recipes } from "@/db/schema";
import { getRecipeSummaryMetrics } from "@/lib/recipes/helpers";
import { getActiveStore } from "@/lib/stores/active";

const UpsertRatingSchema = z.object({
  userId: z.string().min(1),
  stars: z.number().int().min(1).max(5),
  wouldMakeAgain: z.boolean().default(true),
  notes: z.string().nullable().optional(),
});

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: recipeId } = await context.params;
    const body = UpsertRatingSchema.parse(await req.json());
    const db = getDb();

    const recipe = db.select().from(recipes).where(eq(recipes.id, recipeId)).get();
    if (!recipe) {
      return NextResponse.json({ error: "Recipe not found" }, { status: 404 });
    }

    const now = new Date().toISOString();
    const existing = db
      .select()
      .from(recipeRatings)
      .where(
        and(eq(recipeRatings.recipeId, recipeId), eq(recipeRatings.userId, body.userId))
      )
      .get();

    if (existing) {
      db.update(recipeRatings)
        .set({
          stars: body.stars,
          wouldMakeAgain: body.wouldMakeAgain ? 1 : 0,
          notes: body.notes ?? null,
          updatedAt: now,
        })
        .where(eq(recipeRatings.id, existing.id))
        .run();
    } else {
      db.insert(recipeRatings)
        .values({
          id: crypto.randomUUID(),
          recipeId,
          userId: body.userId,
          stars: body.stars,
          wouldMakeAgain: body.wouldMakeAgain ? 1 : 0,
          notes: body.notes ?? null,
          updatedAt: now,
        })
        .run();
    }

    const store = getActiveStore(db);
    const metrics = getRecipeSummaryMetrics(db, recipe.id, recipe.servings, recipe.title, store.id);
    return NextResponse.json({ ok: true, ratings: metrics.ratings });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save rating" },
      { status: 400 }
    );
  }
}
