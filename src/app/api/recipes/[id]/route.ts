import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { recipeIngredients, recipes } from "@/db/schema";
import { getRecipeSummaryMetrics } from "@/lib/recipes/helpers";
import { getActiveStore } from "@/lib/stores/active";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDb();
  const store = getActiveStore(db);

  const recipe = db.select().from(recipes).where(eq(recipes.id, id)).get();
  if (!recipe) {
    return NextResponse.json({ error: "Recipe not found" }, { status: 404 });
  }

  const ingredients = db
    .select()
    .from(recipeIngredients)
    .where(eq(recipeIngredients.recipeId, id))
    .orderBy(asc(recipeIngredients.sortOrder))
    .all();

  const metrics = getRecipeSummaryMetrics(db, recipe.id, recipe.servings, recipe.title, store.id);

  return NextResponse.json({
    recipe: {
      ...recipe,
      instructions: (() => {
        try {
          return JSON.parse(recipe.instructionsJson) as string[];
        } catch {
          return [];
        }
      })(),
      tags: (() => {
        try {
          return JSON.parse(recipe.tagsJson) as string[];
        } catch {
          return [];
        }
      })(),
      ingredients,
      pricing: metrics.pricing,
      ratings: metrics.ratings,
    },
    storeId: store.id,
  });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDb();
  db.delete(recipes).where(eq(recipes.id, id)).run();
  return NextResponse.json({ ok: true });
}
