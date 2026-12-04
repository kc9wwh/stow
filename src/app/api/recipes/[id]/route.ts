import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { recipeIngredients, recipes } from "@/db/schema";
import { getRecipeSummaryMetrics, updateRecipeInDb } from "@/lib/recipes/helpers";
import { getActiveStore } from "@/lib/stores/active";

const UpdateRecipeSchema = z.object({
  title: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  servings: z.number().int().positive().optional(),
  prepTimeMinutes: z.number().int().nonnegative().nullable().optional(),
  cookTimeMinutes: z.number().int().nonnegative().nullable().optional(),
  instructions: z.array(z.string().trim().min(1)).min(1).optional(),
  tags: z.array(z.string()).optional(),
  ingredients: z
    .array(
      z.object({
        id: z.string().optional(),
        rawText: z.string().trim().min(1),
        canonicalName: z.string().trim().nullable().optional(),
        quantity: z.number().positive().nullable().optional(),
        unit: z.string().nullable().optional(),
        prepNote: z.string().nullable().optional(),
        section: z.string().nullable().optional(),
        isOptional: z.boolean().optional(),
      })
    )
    .min(1)
    .optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const url = new URL(req.url);
  const servingsParam = url.searchParams.get("servings");
  const parsedServings = servingsParam ? Number(servingsParam) : NaN;
  const servingsOverride =
    Number.isInteger(parsedServings) && parsedServings > 0 ? parsedServings : null;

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

  const metrics = getRecipeSummaryMetrics(
    db,
    recipe.id,
    recipe.servings,
    recipe.title,
    store.id,
    servingsOverride
  );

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

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = UpdateRecipeSchema.parse(await req.json());
    const db = getDb();
    const store = getActiveStore(db);

    const updated = updateRecipeInDb(db, store.id, id, body);
    if (!updated) {
      return NextResponse.json({ error: "Recipe not found" }, { status: 404 });
    }

    return NextResponse.json({
      recipe: updated,
      storeId: store.id,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update recipe" },
      { status: 400 }
    );
  }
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
