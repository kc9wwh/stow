import crypto from "node:crypto";
import { asc, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import {
  aisles,
  canonicalIngredients,
  pantryItems,
  recipeIngredients,
  recipeRatings,
  recipes,
  storeItems,
  users,
} from "@/db/schema";
import { calculateMealPlanPricing } from "@/lib/pricing/engine";
import {
  matchCanonicalIngredient,
  type CanonicalMatchCandidate,
} from "@/lib/recipes/canonical-matcher";
import { parseIngredientLine } from "@/lib/recipes/ingredient-parser";
import {
  normalizeSectionName,
  orderIngredientsBySection,
} from "@/lib/recipes/sections";

export function buildCanonicalLookup(
  db: BetterSQLite3Database<typeof schema>,
  storeId?: string
) {
  const all = db.select().from(canonicalIngredients).all();
  const pricedCanonicalIds = new Set(
    (storeId
      ? db.select().from(storeItems).where(eq(storeItems.storeId, storeId)).all()
      : db.select().from(storeItems).all()
    ).map((s) => s.canonicalIngredientId)
  );

  const candidates: CanonicalMatchCandidate[] = all.map((c) => {
    let aliases: string[] = [];
    try {
      const parsed = JSON.parse(c.aliasesJson);
      if (Array.isArray(parsed)) {
        aliases = parsed.filter((x): x is string => typeof x === "string");
      }
    } catch {
      aliases = [];
    }
    return {
      id: c.id,
      canonicalName: c.canonicalName,
      displayName: c.displayName,
      aliases,
      hasStoreItem: pricedCanonicalIds.has(c.id),
    };
  });

  return (name: string): string | null => {
    const matched = matchCanonicalIngredient(name, candidates);
    return matched?.id ?? null;
  };
}

export function getRecipeSummaryMetrics(
  db: BetterSQLite3Database<typeof schema>,
  recipeId: string,
  servings: number,
  title: string,
  storeId: string,
  servingsOverride?: number | null
) {
  const ings = db
    .select()
    .from(recipeIngredients)
    .where(eq(recipeIngredients.recipeId, recipeId))
    .all();

  const allCanonical = db.select().from(canonicalIngredients).all();
  const storeAisles = db.select().from(aisles).where(eq(aisles.storeId, storeId)).all();
  const aisleMap = new Map(storeAisles.map((a) => [a.id, a]));
  const items = db.select().from(storeItems).where(eq(storeItems.storeId, storeId)).all();
  const pantry = db.select().from(pantryItems).all();

  const pricing = calculateMealPlanPricing({
    meals: [
      {
        recipeId,
        recipeTitle: title,
        baseServings: servings,
        servingsOverride:
          servingsOverride && servingsOverride > 0 ? servingsOverride : null,
        ingredients: ings.map((i) => ({
          canonicalIngredientId: i.canonicalIngredientId,
          canonicalNameFallback: i.canonicalNameFallback,
          rawText: i.rawText,
          quantity: i.quantity,
          unit: i.unit,
          isOptional: i.isOptional === 1,
        })),
      },
    ],
    canonicalIngredients: allCanonical.map((c) => ({
      id: c.id,
      canonicalName: c.canonicalName,
      displayName: c.displayName,
      category: c.category,
      gramsPerCup: c.gramsPerCup,
      gramsPerEach: c.gramsPerEach,
      aliases: (() => {
        try {
          return JSON.parse(c.aliasesJson);
        } catch {
          return [];
        }
      })(),
    })),
    storeItems: items.map((s) => {
      const a = aisleMap.get(s.aisleId);
      return {
        id: s.id,
        aisleId: s.aisleId,
        aisleName: a?.name,
        aisleNumber: a?.aisleNumber,
        aisleSortOrder: a?.sortOrder,
        canonicalIngredientId: s.canonicalIngredientId,
        productName: s.productName,
        packageLabel: s.packageLabel,
        packageQty: s.packageQty,
        packageUnit: s.packageUnit,
        priceCents: s.priceCents,
        isPreferred: s.isPreferred === 1,
      };
    }),
    pantryItems: pantry.map((p) => ({
      canonicalIngredientId: p.canonicalIngredientId,
      status: p.status,
    })),
  });

  const ratings = db
    .select({
      rating: recipeRatings,
      user: users,
    })
    .from(recipeRatings)
    .innerJoin(users, eq(recipeRatings.userId, users.id))
    .where(eq(recipeRatings.recipeId, recipeId))
    .all();

  const ratingCount = ratings.length;
  const averageStars =
    ratingCount > 0
      ? Number(
          (ratings.reduce((sum, r) => sum + r.rating.stars, 0) / ratingCount).toFixed(1)
        )
      : null;
  const wouldMakeAgainPct =
    ratingCount > 0
      ? Math.round(
          (ratings.filter((r) => r.rating.wouldMakeAgain === 1).length / ratingCount) *
            100
        )
      : null;

  return {
    pricing,
    ratings: {
      averageStars,
      ratingCount,
      wouldMakeAgainPct,
      breakdown: ratings.map(({ rating, user }) => ({
        id: rating.id,
        userId: user.id,
        userName: user.name,
        avatarEmoji: user.avatarEmoji,
        avatarColor: user.avatarColor,
        stars: rating.stars,
        wouldMakeAgain: rating.wouldMakeAgain === 1,
        notes: rating.notes,
        updatedAt: rating.updatedAt,
      })),
    },
  };
}

export interface UpdateRecipeIngredientInput {
  id?: string;
  rawText: string;
  canonicalName?: string | null;
  quantity?: number | null;
  unit?: string | null;
  prepNote?: string | null;
  section?: string | null;
  isOptional?: boolean;
}

export interface UpdateRecipeInput {
  title?: string;
  description?: string;
  servings?: number;
  prepTimeMinutes?: number | null;
  cookTimeMinutes?: number | null;
  instructions?: string[];
  tags?: string[];
  ingredients?: UpdateRecipeIngredientInput[];
}

export function updateRecipeInDb(
  db: BetterSQLite3Database<typeof schema>,
  storeId: string,
  recipeId: string,
  input: UpdateRecipeInput
) {
  const existing = db.select().from(recipes).where(eq(recipes.id, recipeId)).get();
  if (!existing) return null;

  const lookupCanonical = buildCanonicalLookup(db, storeId);
  const now = new Date().toISOString();

  db.transaction((tx) => {
    const recipePatch: Partial<typeof recipes.$inferInsert> = {
      updatedAt: now,
    };
    if (input.title !== undefined) recipePatch.title = input.title.trim();
    if (input.description !== undefined) recipePatch.description = input.description;
    if (input.servings !== undefined) recipePatch.servings = input.servings;
    if (input.prepTimeMinutes !== undefined) {
      recipePatch.prepTimeMinutes = input.prepTimeMinutes;
    }
    if (input.cookTimeMinutes !== undefined) {
      recipePatch.cookTimeMinutes = input.cookTimeMinutes;
    }
    if (input.instructions !== undefined) {
      recipePatch.instructionsJson = JSON.stringify(input.instructions);
    }
    if (input.tags !== undefined) {
      recipePatch.tagsJson = JSON.stringify(input.tags);
    }

    tx.update(recipes).set(recipePatch).where(eq(recipes.id, recipeId)).run();

    if (input.ingredients !== undefined) {
      const existingIds = new Set(
        tx
          .select({ id: recipeIngredients.id })
          .from(recipeIngredients)
          .where(eq(recipeIngredients.recipeId, recipeId))
          .all()
          .map((r) => r.id)
      );
      const usedIds = new Set<string>();

      const ordered = orderIngredientsBySection(
        input.ingredients.map((ing) => ({
          ...ing,
          section: normalizeSectionName(ing.section),
        }))
      );

      tx.delete(recipeIngredients)
        .where(eq(recipeIngredients.recipeId, recipeId))
        .run();

      ordered.forEach((ing, idx) => {
        const parsed = parseIngredientLine(ing.rawText);
        const canonicalName =
          ing.canonicalName && ing.canonicalName.trim()
            ? ing.canonicalName.trim().toLowerCase()
            : parsed.canonicalName;
        const quantity =
          ing.quantity !== undefined ? ing.quantity : parsed.quantity;
        const unit = ing.unit !== undefined ? ing.unit : parsed.unit;
        const prepNote =
          ing.prepNote !== undefined ? ing.prepNote : parsed.prepNote;

        const id =
          ing.id && existingIds.has(ing.id) && !usedIds.has(ing.id)
            ? ing.id
            : crypto.randomUUID();
        usedIds.add(id);

        const canonicalId = lookupCanonical(canonicalName);

        tx.insert(recipeIngredients)
          .values({
            id,
            recipeId,
            canonicalIngredientId: canonicalId,
            rawText: ing.rawText.trim(),
            canonicalNameFallback: canonicalName,
            quantity: quantity ?? null,
            unit: unit ?? null,
            prepNote: prepNote ?? null,
            section: normalizeSectionName(ing.section),
            isOptional: ing.isOptional ? 1 : 0,
            sortOrder: idx,
          })
          .run();
      });
    }
  });

  const updatedRecipe = db
    .select()
    .from(recipes)
    .where(eq(recipes.id, recipeId))
    .get()!;
  const updatedIngredients = db
    .select()
    .from(recipeIngredients)
    .where(eq(recipeIngredients.recipeId, recipeId))
    .orderBy(asc(recipeIngredients.sortOrder))
    .all();
  const metrics = getRecipeSummaryMetrics(
    db,
    updatedRecipe.id,
    updatedRecipe.servings,
    updatedRecipe.title,
    storeId
  );

  return {
    ...updatedRecipe,
    instructions: (() => {
      try {
        return JSON.parse(updatedRecipe.instructionsJson) as string[];
      } catch {
        return [];
      }
    })(),
    tags: (() => {
      try {
        return JSON.parse(updatedRecipe.tagsJson) as string[];
      } catch {
        return [];
      }
    })(),
    ingredients: updatedIngredients,
    pricing: metrics.pricing,
    ratings: metrics.ratings,
  };
}
