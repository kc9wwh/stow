import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import {
  aisles,
  canonicalIngredients,
  pantryItems,
  recipeIngredients,
  recipeRatings,
  storeItems,
  users,
} from "@/db/schema";
import { calculateMealPlanPricing } from "@/lib/pricing/engine";
import {
  matchCanonicalIngredient,
  type CanonicalMatchCandidate,
} from "@/lib/recipes/canonical-matcher";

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
  storeId: string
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
