import crypto from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { recipeIngredients, recipes } from "@/db/schema";
import { buildCanonicalLookup, getRecipeSummaryMetrics } from "@/lib/recipes/helpers";
import { normalizeSectionName, orderIngredientsBySection } from "@/lib/recipes/sections";
import { getActiveStore } from "@/lib/stores/active";
import { saveBase64Upload } from "@/lib/uploads";

const CreateRecipeSchema = z.object({
  title: z.string().trim().min(1),
  description: z.string().default(""),
  servings: z.number().int().positive().default(4),
  prepTimeMinutes: z.number().int().nonnegative().nullable().optional(),
  cookTimeMinutes: z.number().int().nonnegative().nullable().optional(),
  sourceType: z
    .enum(["manual", "url", "social_text", "photo_card", "meal_kit_card"])
    .default("manual"),
  sourceUrl: z.string().nullable().optional(),
  imageBase64: z.string().nullable().optional(),
  imageMimeType: z.string().nullable().optional(),
  instructions: z.array(z.string().trim().min(1)).min(1),
  tags: z.array(z.string()).default([]),
  createdByUserId: z.string().nullable().optional(),
  ingredients: z
    .array(
      z.object({
        rawText: z.string().trim().min(1),
        canonicalName: z.string().trim().min(1),
        quantity: z.number().positive().nullable().optional(),
        unit: z.string().nullable().optional(),
        prepNote: z.string().nullable().optional(),
        section: z.string().nullable().optional(),
        isOptional: z.boolean().optional(),
      })
    )
    .min(1),
});

export async function GET() {
  const db = getDb();
  const store = getActiveStore(db);
  const allRecipes = db
    .select()
    .from(recipes)
    .orderBy(desc(recipes.createdAt))
    .all();

  const enriched = allRecipes.map((r) => {
    const metrics = getRecipeSummaryMetrics(db, r.id, r.servings, r.title, store.id);
    return {
      ...r,
      instructions: (() => {
        try {
          return JSON.parse(r.instructionsJson) as string[];
        } catch {
          return [];
        }
      })(),
      tags: (() => {
        try {
          return JSON.parse(r.tagsJson) as string[];
        } catch {
          return [];
        }
      })(),
      estimatedCheckoutCents: metrics.pricing.estimatedCheckoutCents,
      amortizedTotalCents: metrics.pricing.amortizedTotalCents,
      perServingAmortizedCents: metrics.pricing.perServingAmortizedCents,
      unpricedCount: metrics.pricing.unpricedCount,
      ratings: metrics.ratings,
    };
  });

  return NextResponse.json({ recipes: enriched, storeId: store.id });
}

export async function POST(req: Request) {
  try {
    const body = CreateRecipeSchema.parse(await req.json());
    const db = getDb();
    const store = getActiveStore(db);
    const now = new Date().toISOString();
    const lookupCanonical = buildCanonicalLookup(db, store.id);

    let imagePath: string | null = null;
    if (body.imageBase64) {
      imagePath = saveBase64Upload(body.imageBase64, body.imageMimeType ?? "image/jpeg");
    }

    const recipeId = crypto.randomUUID();

    db.transaction((tx) => {
      tx.insert(recipes)
        .values({
          id: recipeId,
          title: body.title,
          description: body.description,
          servings: body.servings,
          prepTimeMinutes: body.prepTimeMinutes ?? null,
          cookTimeMinutes: body.cookTimeMinutes ?? null,
          sourceType: body.sourceType,
          sourceUrl: body.sourceUrl ?? null,
          imagePath,
          instructionsJson: JSON.stringify(body.instructions),
          tagsJson: JSON.stringify(body.tags),
          createdByUserId: body.createdByUserId ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const orderedIngredients = orderIngredientsBySection(
        body.ingredients.map((ing) => ({
          ...ing,
          section: normalizeSectionName(ing.section),
        }))
      );

      orderedIngredients.forEach((ing, idx) => {
        const canonicalId = lookupCanonical(ing.canonicalName);
        tx.insert(recipeIngredients)
          .values({
            id: crypto.randomUUID(),
            recipeId,
            canonicalIngredientId: canonicalId,
            rawText: ing.rawText,
            canonicalNameFallback: ing.canonicalName.toLowerCase(),
            quantity: ing.quantity ?? null,
            unit: ing.unit ?? null,
            prepNote: ing.prepNote ?? null,
            section: normalizeSectionName(ing.section),
            isOptional: ing.isOptional ? 1 : 0,
            sortOrder: idx,
          })
          .run();
      });
    });

    const created = db.select().from(recipes).where(eq(recipes.id, recipeId)).get();
    return NextResponse.json({ recipe: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create recipe" },
      { status: 400 }
    );
  }
}
