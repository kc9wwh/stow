import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import { canonicalIngredients, pantryItems, storeItems } from "@/db/schema";
import {
  matchCanonicalIngredient,
  type CanonicalMatchCandidate,
} from "@/lib/recipes/canonical-matcher";

export interface BulkPantryItemInput {
  canonicalName: string;
  displayName: string;
  location: "pantry" | "fridge" | "freezer" | "spice_rack" | "other";
  status: "in_stock" | "running_low" | "out_of_stock";
}

function parseAliasesJson(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

export function upsertBulkPantryItems(
  db: BetterSQLite3Database<typeof schema>,
  storeId: string,
  items: BulkPantryItemInput[],
  userId?: string
): number {
  const now = new Date().toISOString();

  return db.transaction((tx) => {
    const allCanonical = tx.select().from(canonicalIngredients).all();
    const pricedCanonicalIds = new Set(
      tx
        .select({ canonicalIngredientId: storeItems.canonicalIngredientId })
        .from(storeItems)
        .where(eq(storeItems.storeId, storeId))
        .all()
        .map((s) => s.canonicalIngredientId)
    );

    const candidates: CanonicalMatchCandidate[] = allCanonical.map((c) => ({
      id: c.id,
      canonicalName: c.canonicalName,
      displayName: c.displayName,
      aliases: parseAliasesJson(c.aliasesJson),
      hasStoreItem: pricedCanonicalIds.has(c.id),
    }));

    const byExactCanonicalName = new Map<string, string>(
      allCanonical.map((c) => [c.canonicalName, c.id])
    );

    let count = 0;
    for (const entry of items) {
      const norm = entry.canonicalName.trim().toLowerCase().replace(/\s+/g, " ");
      let canonicalId =
        matchCanonicalIngredient(entry.canonicalName, candidates)?.id ??
        matchCanonicalIngredient(entry.displayName, candidates)?.id ??
        byExactCanonicalName.get(norm) ??
        null;

      if (!canonicalId) {
        canonicalId =
          tx
            .select({ id: canonicalIngredients.id })
            .from(canonicalIngredients)
            .where(eq(canonicalIngredients.canonicalName, norm))
            .get()?.id ?? null;
      }

      if (!canonicalId) {
        canonicalId = crypto.randomUUID();
        tx.insert(canonicalIngredients)
          .values({
            id: canonicalId,
            canonicalName: norm,
            displayName: entry.displayName,
            category: entry.location === "spice_rack" ? "Spices" : "Pantry",
            defaultUnit: "each",
            aliasesJson: JSON.stringify([norm]),
          })
          .run();
        byExactCanonicalName.set(norm, canonicalId);
        candidates.push({
          id: canonicalId,
          canonicalName: norm,
          displayName: entry.displayName,
          aliases: [norm],
          hasStoreItem: false,
        });
      }

      const existingPantry = tx
        .select()
        .from(pantryItems)
        .where(eq(pantryItems.canonicalIngredientId, canonicalId))
        .get();

      if (existingPantry) {
        tx.update(pantryItems)
          .set({
            status: entry.status,
            location: entry.location,
            updatedByUserId: userId ?? existingPantry.updatedByUserId,
            updatedAt: now,
          })
          .where(eq(pantryItems.id, existingPantry.id))
          .run();
      } else {
        tx.insert(pantryItems)
          .values({
            id: crypto.randomUUID(),
            canonicalIngredientId: canonicalId,
            status: entry.status,
            location: entry.location,
            updatedByUserId: userId ?? null,
            updatedAt: now,
          })
          .run();
      }
      count++;
    }
    return count;
  });
}
