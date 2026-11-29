import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import {
  aisles,
  appSettings,
  canonicalIngredients,
  storeItems,
  stores,
} from "@/db/schema";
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
        tx.update(storeItems)
          .set({
            aisleId,
            productName: item.productName,
            packageQty: item.packageQty,
            packageUnit: item.packageUnit,
            priceCents: item.priceCents,
            receiptAliasesJson: JSON.stringify(mergedReceiptAliases),
            lastPriceUpdatedAt: now,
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

    return {
      storeId,
      slug: template.metadata.slug,
      name: template.metadata.name,
      aisleCount: template.aisles.length,
      itemCount: template.items.length,
    };
  });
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
