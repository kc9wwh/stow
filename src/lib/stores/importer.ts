import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import {
  aisles,
  appSettings,
  canonicalIngredients,
  pantryItems,
  recipeIngredients,
  storeItems,
  stores,
} from "@/db/schema";
import {
  matchCanonicalIngredient,
  matchPantryCanonicalByName,
  type CanonicalMatchCandidate,
} from "@/lib/recipes/canonical-matcher";
import { parseIngredientLine } from "@/lib/recipes/ingredient-parser";
import { StoreTemplateSchema, type StoreTemplate, type StoreUnit } from "./schema";

function normalizeCanonicalName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function parseStringArray(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export interface ImportStoreResult {
  storeId: string;
  slug: string;
  name: string;
  aisleCount: number;
  itemCount: number;
}

export function importStoreTemplate(
  db: BetterSQLite3Database<typeof schema>,
  rawTemplate: unknown,
  options?: { setPrimary?: boolean; sourceTemplate?: string }
): ImportStoreResult {
  const template = StoreTemplateSchema.parse(rawTemplate);
  const now = new Date().toISOString();

  return db.transaction((tx) => {
    const existingStore = tx
      .select()
      .from(stores)
      .where(eq(stores.slug, template.metadata.slug))
      .get();

    const storeId = existingStore?.id ?? crypto.randomUUID();

    if (options?.setPrimary) {
      tx.update(stores).set({ isPrimary: 0, updatedAt: now }).run();
    }

    if (existingStore) {
      tx.update(stores)
        .set({
          name: template.metadata.name,
          location: template.metadata.location,
          address: template.metadata.address ?? null,
          currency: template.metadata.currency,
          schemaVersion: template.schemaVersion,
          sourceTemplate: options?.sourceTemplate ?? existingStore.sourceTemplate ?? null,
          isPrimary: options?.setPrimary ? 1 : existingStore.isPrimary,
          updatedAt: now,
        })
        .where(eq(stores.id, storeId))
        .run();
    } else {
      tx.insert(stores)
        .values({
          id: storeId,
          slug: template.metadata.slug,
          name: template.metadata.name,
          location: template.metadata.location,
          address: template.metadata.address ?? null,
          currency: template.metadata.currency,
          schemaVersion: template.schemaVersion,
          sourceTemplate: options?.sourceTemplate ?? null,
          isPrimary: options?.setPrimary ? 1 : 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    if (options?.setPrimary) {
      tx.insert(appSettings)
        .values({ key: "primary_store_id", value: storeId, updatedAt: now })
        .onConflictDoUpdate({
          target: appSettings.key,
          set: { value: storeId, updatedAt: now },
        })
        .run();
    }

    // Upsert aisles by (storeId, code)
    const aisleIdByCode = new Map<string, string>();
    for (const aisle of template.aisles) {
      const existingAisle = tx
        .select()
        .from(aisles)
        .where(and(eq(aisles.storeId, storeId), eq(aisles.code, aisle.code)))
        .get();

      const aisleId = existingAisle?.id ?? crypto.randomUUID();
      if (existingAisle) {
        tx.update(aisles)
          .set({
            name: aisle.name,
            aisleNumber: aisle.aisleNumber ?? null,
            sortOrder: aisle.sortOrder,
            categoryGroup: aisle.categoryGroup ?? "other",
          })
          .where(eq(aisles.id, aisleId))
          .run();
      } else {
        tx.insert(aisles)
          .values({
            id: aisleId,
            storeId,
            code: aisle.code,
            name: aisle.name,
            aisleNumber: aisle.aisleNumber ?? null,
            sortOrder: aisle.sortOrder,
            categoryGroup: aisle.categoryGroup ?? "other",
          })
          .run();
      }
      aisleIdByCode.set(aisle.code, aisleId);
    }

    // Upsert canonical ingredients & store items
    for (const item of template.items) {
      const canonicalNorm = normalizeCanonicalName(item.canonicalName);
      let canonical = tx
        .select()
        .from(canonicalIngredients)
        .where(eq(canonicalIngredients.canonicalName, canonicalNorm))
        .get();

      const incomingAliases = Array.from(
        new Set(
          [canonicalNorm, ...(item.aliases ?? []).map((a) => normalizeCanonicalName(a))].filter(
            Boolean
          )
        )
      );

      if (canonical) {
        const mergedAliases = Array.from(
          new Set([...parseStringArray(canonical.aliasesJson), ...incomingAliases])
        );
        tx.update(canonicalIngredients)
          .set({
            displayName: canonical.displayName || item.displayName,
            category: item.category || canonical.category,
            gramsPerCup: item.gramsPerCup ?? canonical.gramsPerCup,
            gramsPerEach: item.gramsPerEach ?? canonical.gramsPerEach,
            aliasesJson: JSON.stringify(mergedAliases),
          })
          .where(eq(canonicalIngredients.id, canonical.id))
          .run();
      } else {
        const canonicalId = crypto.randomUUID();
        tx.insert(canonicalIngredients)
          .values({
            id: canonicalId,
            canonicalName: canonicalNorm,
            displayName: item.displayName,
            category: item.category,
            defaultUnit: item.packageUnit,
            gramsPerCup: item.gramsPerCup ?? null,
            gramsPerEach: item.gramsPerEach ?? null,
            aliasesJson: JSON.stringify(incomingAliases),
          })
          .run();
        canonical = tx
          .select()
          .from(canonicalIngredients)
          .where(eq(canonicalIngredients.id, canonicalId))
          .get()!;
      }

      const aisleId = aisleIdByCode.get(item.aisleCode)!;
      const existingStoreItem = tx
        .select()
        .from(storeItems)
        .where(
          and(
            eq(storeItems.storeId, storeId),
            eq(storeItems.canonicalIngredientId, canonical.id),
            eq(storeItems.packageLabel, item.packageLabel)
          )
        )
        .get();

      const incomingReceiptAliases = Array.from(
        new Set((item.receiptAliases ?? []).map((r) => r.trim().toUpperCase()).filter(Boolean))
      );

      if (existingStoreItem) {
        const mergedReceiptAliases = Array.from(
          new Set([
            ...parseStringArray(existingStoreItem.receiptAliasesJson),
            ...incomingReceiptAliases,
          ])
        );
        const keepCustomPrice =
          existingStoreItem.priceSource === "receipt" ||
          existingStoreItem.priceSource === "manual";
        tx.update(storeItems)
          .set({
            aisleId,
            productName: item.productName,
            packageQty: item.packageQty,
            packageUnit: item.packageUnit,
            priceCents: keepCustomPrice
              ? existingStoreItem.priceCents
              : item.priceCents,
            receiptAliasesJson: JSON.stringify(mergedReceiptAliases),
            lastPriceUpdatedAt: keepCustomPrice
              ? existingStoreItem.lastPriceUpdatedAt
              : now,
          })
          .where(eq(storeItems.id, existingStoreItem.id))
          .run();
      } else {
        tx.insert(storeItems)
          .values({
            id: crypto.randomUUID(),
            storeId,
            aisleId,
            canonicalIngredientId: canonical.id,
            productName: item.productName,
            packageLabel: item.packageLabel,
            packageQty: item.packageQty,
            packageUnit: item.packageUnit,
            priceCents: item.priceCents,
            isPreferred: 1,
            priceSource: "template",
            receiptAliasesJson: JSON.stringify(incomingReceiptAliases),
            lastPriceUpdatedAt: now,
          })
          .run();
      }
    }

    reconcileRecipesAndPantryWithCatalogTx(tx, storeId);

    return {
      storeId,
      slug: template.metadata.slug,
      name: template.metadata.name,
      aisleCount: template.aisles.length,
      itemCount: template.items.length,
    };
  });
}

export interface ReconcileCatalogResult {
  updatedRecipeIngredients: number;
  updatedPantryItems: number;
  mergedPantryItems: number;
}

const PANTRY_STATUS_RANK: Record<"out_of_stock" | "running_low" | "in_stock", number> = {
  out_of_stock: 0,
  running_low: 1,
  in_stock: 2,
};

function resolvePrimaryStoreIdTx(
  tx: Parameters<Parameters<BetterSQLite3Database<typeof schema>["transaction"]>[0]>[0]
): string | null {
  const setting = tx
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, "primary_store_id"))
    .get();

  if (setting?.value) {
    const bySetting = tx
      .select({ id: stores.id })
      .from(stores)
      .where(eq(stores.id, setting.value))
      .get();
    if (bySetting) return bySetting.id;
  }

  const byFlag = tx
    .select({ id: stores.id })
    .from(stores)
    .where(eq(stores.isPrimary, 1))
    .get();
  if (byFlag) return byFlag.id;

  const first = tx
    .select({ id: stores.id })
    .from(stores)
    .orderBy(asc(stores.createdAt))
    .limit(1)
    .get();
  return first?.id ?? null;
}

export function reconcileRecipesAndPantryWithCatalog(
  db: BetterSQLite3Database<typeof schema>,
  storeId?: string
): ReconcileCatalogResult {
  return db.transaction((tx) => {
    const targetStoreId = storeId ?? resolvePrimaryStoreIdTx(tx);
    if (!targetStoreId) {
      return {
        updatedRecipeIngredients: 0,
        updatedPantryItems: 0,
        mergedPantryItems: 0,
      };
    }
    return reconcileRecipesAndPantryWithCatalogTx(tx, targetStoreId);
  });
}

function reconcileRecipesAndPantryWithCatalogTx(
  tx: Parameters<Parameters<BetterSQLite3Database<typeof schema>["transaction"]>[0]>[0],
  storeId: string
): ReconcileCatalogResult {
  let updatedRecipeIngredients = 0;
  let updatedPantryItems = 0;
  let mergedPantryItems = 0;

  const allCanonical = tx.select().from(canonicalIngredients).all();
  const storeCatalog = tx
    .select()
    .from(storeItems)
    .where(eq(storeItems.storeId, storeId))
    .all();

  const pricedCanonicalIds = new Set(storeCatalog.map((s) => s.canonicalIngredientId));

  const candidates: CanonicalMatchCandidate[] = allCanonical.map((c) => ({
    id: c.id,
    canonicalName: c.canonicalName,
    displayName: c.displayName,
    aliases: parseStringArray(c.aliasesJson),
    hasStoreItem: pricedCanonicalIds.has(c.id),
  }));

  // 1. Reconcile unpriced shadow pantry items first (e.g. "salt" -> "kosher salt")
  const allPantry = tx.select().from(pantryItems).all();
  const pantryByCanonicalId = new Map(allPantry.map((p) => [p.canonicalIngredientId, p]));
  const canonicalById = new Map(allCanonical.map((c) => [c.id, c]));

  for (const p of allPantry) {
    if (pricedCanonicalIds.has(p.canonicalIngredientId)) continue;
    const shadow = canonicalById.get(p.canonicalIngredientId);
    if (!shadow) continue;

    const matched =
      matchCanonicalIngredient(shadow.canonicalName, candidates) ??
      matchCanonicalIngredient(shadow.displayName, candidates);
    if (!matched || !matched.hasStoreItem || matched.id === p.canonicalIngredientId) {
      continue;
    }

    const targetExisting = pantryByCanonicalId.get(matched.id);
    if (!targetExisting) {
      tx.update(pantryItems)
        .set({ canonicalIngredientId: matched.id })
        .where(eq(pantryItems.id, p.id))
        .run();
      pantryByCanonicalId.delete(p.canonicalIngredientId);
      pantryByCanonicalId.set(matched.id, { ...p, canonicalIngredientId: matched.id });
      updatedPantryItems++;
    } else {
      // Keep the higher stocked status when merging shadow pantry row into canonical store item
      if (PANTRY_STATUS_RANK[p.status] > PANTRY_STATUS_RANK[targetExisting.status]) {
        tx.update(pantryItems)
          .set({ status: p.status, updatedAt: p.updatedAt })
          .where(eq(pantryItems.id, targetExisting.id))
          .run();
        pantryByCanonicalId.set(matched.id, {
          ...targetExisting,
          status: p.status,
          updatedAt: p.updatedAt,
        });
      }
      tx.delete(pantryItems).where(eq(pantryItems.id, p.id)).run();
      pantryByCanonicalId.delete(p.canonicalIngredientId);
      mergedPantryItems++;
    }
  }

  const pantryCandidates = candidates.filter((c) => pantryByCanonicalId.has(c.id));

  // 2. Reconcile recipe ingredients (fix missing links, leading ".5"/"/" parser leftovers, or unpriced shadow links)
  const allRecipeIngs = tx.select().from(recipeIngredients).all();
  for (const ing of allRecipeIngs) {
    const alreadyPriced =
      ing.canonicalIngredientId && pricedCanonicalIds.has(ing.canonicalIngredientId);
    if (alreadyPriced) continue;

    let fallbackName = ing.canonicalNameFallback;
    let quantity = ing.quantity;
    let unit = ing.unit;

    if (/^[./]/.test(fallbackName.trim())) {
      const reparsed = parseIngredientLine(ing.rawText);
      fallbackName = reparsed.canonicalName;
      if (quantity === null && reparsed.quantity !== null) quantity = reparsed.quantity;
      if (!unit && reparsed.unit) unit = reparsed.unit;
    }

    const matched = matchCanonicalIngredient(fallbackName, candidates);
    if (
      matched &&
      matched.hasStoreItem &&
      (matched.id !== ing.canonicalIngredientId || fallbackName !== ing.canonicalNameFallback)
    ) {
      tx.update(recipeIngredients)
        .set({
          canonicalIngredientId: matched.id,
          canonicalNameFallback: fallbackName,
          quantity,
          unit,
        })
        .where(eq(recipeIngredients.id, ing.id))
        .run();
      updatedRecipeIngredients++;
      continue;
    }

    if (!ing.canonicalIngredientId && pantryCandidates.length > 0) {
      const pantryMatched = matchPantryCanonicalByName([fallbackName], pantryCandidates);
      if (pantryMatched) {
        tx.update(recipeIngredients)
          .set({
            canonicalIngredientId: pantryMatched.id,
            canonicalNameFallback: fallbackName,
            quantity,
            unit,
          })
          .where(eq(recipeIngredients.id, ing.id))
          .run();
        updatedRecipeIngredients++;
      }
    }
  }

  return {
    updatedRecipeIngredients,
    updatedPantryItems,
    mergedPantryItems,
  };
}

export function exportStoreToTemplate(
  db: BetterSQLite3Database<typeof schema>,
  storeId: string
): StoreTemplate {
  const store = db.select().from(stores).where(eq(stores.id, storeId)).get();
  if (!store) {
    throw new Error(`Store ${storeId} not found`);
  }

  const storeAisles = db
    .select()
    .from(aisles)
    .where(eq(aisles.storeId, storeId))
    .orderBy(asc(aisles.sortOrder))
    .all();

  const aisleCodeById = new Map(storeAisles.map((a) => [a.id, a.code]));

  const rows = db
    .select({
      storeItem: storeItems,
      canonical: canonicalIngredients,
    })
    .from(storeItems)
    .innerJoin(
      canonicalIngredients,
      eq(storeItems.canonicalIngredientId, canonicalIngredients.id)
    )
    .where(eq(storeItems.storeId, storeId))
    .all();

  const template: StoreTemplate = {
    schemaVersion: "1.0.0",
    metadata: {
      slug: store.slug,
      name: store.name,
      location: store.location,
      address: store.address ?? undefined,
      currency: store.currency,
      maintainer: "Stow Community Export",
    },
    aisles: storeAisles.map((a) => ({
      code: a.code,
      name: a.name,
      aisleNumber: a.aisleNumber ?? undefined,
      sortOrder: a.sortOrder,
      categoryGroup: (a.categoryGroup as StoreTemplate["aisles"][number]["categoryGroup"]) || "other",
    })),
    items: rows.map(({ storeItem, canonical }) => ({
      canonicalName: canonical.canonicalName,
      displayName: canonical.displayName,
      category: canonical.category,
      aisleCode: aisleCodeById.get(storeItem.aisleId) ?? storeAisles[0]?.code ?? "other",
      productName: storeItem.productName,
      packageLabel: storeItem.packageLabel,
      packageQty: storeItem.packageQty,
      packageUnit: storeItem.packageUnit as StoreUnit,
      priceCents: storeItem.priceCents,
      gramsPerCup: canonical.gramsPerCup ?? undefined,
      gramsPerEach: canonical.gramsPerEach ?? undefined,
      aliases: parseStringArray(canonical.aliasesJson),
      receiptAliases: parseStringArray(storeItem.receiptAliasesJson),
    })),
  };

  return StoreTemplateSchema.parse(template);
}
