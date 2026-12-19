import crypto from "node:crypto";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import {
  aisles,
  canonicalIngredients,
  groceryTripItems,
  groceryTrips,
  recipeIngredients,
  shoppingListItems,
  shoppingLists,
  storeItems,
} from "@/db/schema";
import { normalizeReceiptLabel } from "@/lib/receipts/matcher";
import {
  matchPantryCanonicalByName,
  normalizeIngredientText,
  type CanonicalMatchCandidate,
} from "@/lib/recipes/canonical-matcher";
import type { StoreUnit } from "@/lib/stores/schema";

const PACKAGING_QUALIFIERS_REGEX =
  /^(?:boneless|skinless|whole|plain|full[- ]fat|low[- ]fat|non[- ]fat|fat[- ]free|unsweetened|sweetened|extra[- ]virgin)\s+/i;

function stripPackagingQualifiers(raw: string): string {
  let prev = "";
  let cur = normalizeIngredientText(raw);
  while (cur !== prev) {
    prev = cur;
    cur = cur.replace(PACKAGING_QUALIFIERS_REGEX, "").trim();
  }
  return cur;
}

function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

function toDisplayName(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  if (trimmed === trimmed.toLowerCase() || trimmed === trimmed.toUpperCase()) {
    return trimmed.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return trimmed;
}

export function pickPreferredStoreItem<
  T extends { isPreferred: number; lastPriceUpdatedAt: string },
>(items: T[]): T | null {
  if (items.length === 0) return null;
  const sorted = [...items].sort((a, b) => {
    if (a.isPreferred !== b.isPreferred) {
      return b.isPreferred - a.isPreferred;
    }
    return b.lastPriceUpdatedAt.localeCompare(a.lastPriceUpdatedAt);
  });
  return sorted[0];
}

export interface ResolveManualItemPricingInput {
  displayName: string;
  canonicalIngredientId?: string | null;
  storeItemId?: string | null;
  explicitAisleId?: string | null;
  fallbackAisleId?: string | null;
  packageLabel?: string | null;
  unitPriceCents?: number;
}

export interface ResolvedManualItemPricing {
  canonicalIngredientId: string | null;
  storeItemId: string | null;
  aisleId: string | null;
  packageLabel: string;
  unitPriceCents: number;
  isUnpriced: 0 | 1;
  matchedVia:
    | "store_item_id"
    | "canonical_id"
    | "catalog_match"
    | "receipt_history"
    | "none";
}

/**
 * Resolves catalog pricing, aisle, and package label for manually added or
 * pantry-added shopping list items, falling back to recent receipt history
 * and flagging genuinely unknown items as `isUnpriced: 1`.
 */
export function resolveManualItemPricing(
  db: BetterSQLite3Database<typeof schema>,
  storeId: string,
  input: ResolveManualItemPricingInput
): ResolvedManualItemPricing {
  const explicitAisleId = input.explicitAisleId?.trim() || null;
  const fallbackAisleId = input.fallbackAisleId?.trim() || null;
  const defaultPackageLabel = input.packageLabel?.trim() || "1 item";

  // Tier 1: Explicit storeItemId
  if (input.storeItemId) {
    const directStoreItem = db
      .select()
      .from(storeItems)
      .where(eq(storeItems.id, input.storeItemId))
      .get();

    if (directStoreItem && directStoreItem.storeId === storeId) {
      return {
        canonicalIngredientId: directStoreItem.canonicalIngredientId,
        storeItemId: directStoreItem.id,
        aisleId: explicitAisleId ?? directStoreItem.aisleId,
        packageLabel: directStoreItem.packageLabel,
        unitPriceCents: directStoreItem.priceCents,
        isUnpriced: 0,
        matchedVia: "store_item_id",
      };
    }
  }

  // Tier 2: Explicit canonicalIngredientId -> preferred store item in active store
  if (input.canonicalIngredientId) {
    const byCanonical = db
      .select()
      .from(storeItems)
      .where(
        and(
          eq(storeItems.storeId, storeId),
          eq(storeItems.canonicalIngredientId, input.canonicalIngredientId)
        )
      )
      .all();
    const preferred = pickPreferredStoreItem(byCanonical);
    if (preferred) {
      return {
        canonicalIngredientId: preferred.canonicalIngredientId,
        storeItemId: preferred.id,
        aisleId: explicitAisleId ?? preferred.aisleId,
        packageLabel: preferred.packageLabel,
        unitPriceCents: preferred.priceCents,
        isUnpriced: 0,
        matchedVia: "canonical_id",
      };
    }
  }

  // Tier 3: High-precision catalog match by receipt alias, canonical name, aliases, or productName
  const catalogRows = db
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
    .all()
    .sort((a, b) => {
      if (a.storeItem.isPreferred !== b.storeItem.isPreferred) {
        return b.storeItem.isPreferred - a.storeItem.isPreferred;
      }
      return b.storeItem.lastPriceUpdatedAt.localeCompare(
        a.storeItem.lastPriceUpdatedAt
      );
    });

  if (catalogRows.length > 0 && input.displayName.trim()) {
    // 3a: Exact learned receipt alias match
    const normQueryReceipt = normalizeReceiptLabel(input.displayName);
    for (const row of catalogRows) {
      const receiptAliases = parseJsonStringArray(
        row.storeItem.receiptAliasesJson
      ).map(normalizeReceiptLabel);
      if (receiptAliases.includes(normQueryReceipt)) {
        return {
          canonicalIngredientId: row.storeItem.canonicalIngredientId,
          storeItemId: row.storeItem.id,
          aisleId: explicitAisleId ?? row.storeItem.aisleId,
          packageLabel: row.storeItem.packageLabel,
          unitPriceCents: row.storeItem.priceCents,
          isUnpriced: 0,
          matchedVia: "catalog_match",
        };
      }
    }

    // 3b: High-precision canonical / productName / alias match (one preferred row per canonical)
    const preferredByCanonical = new Map<
      string,
      (typeof catalogRows)[number]
    >();
    for (const row of catalogRows) {
      if (!preferredByCanonical.has(row.canonical.id)) {
        preferredByCanonical.set(row.canonical.id, row);
      }
    }

    const strictCandidates: CanonicalMatchCandidate[] = [];
    const strippedCandidates: CanonicalMatchCandidate[] = [];

    for (const row of preferredByCanonical.values()) {
      const canonicalAliases = parseJsonStringArray(row.canonical.aliasesJson);
      const allAliases = Array.from(
        new Set([...canonicalAliases, row.storeItem.productName].filter(Boolean))
      );

      strictCandidates.push({
        id: row.storeItem.id,
        canonicalName: row.canonical.canonicalName,
        displayName: row.canonical.displayName,
        aliases: allAliases,
        hasStoreItem: true,
      });

      const strippedAliases = Array.from(
        new Set(
          [
            row.canonical.canonicalName,
            row.canonical.displayName,
            ...allAliases,
          ]
            .map(stripPackagingQualifiers)
            .filter(Boolean)
        )
      );

      strippedCandidates.push({
        id: row.storeItem.id,
        canonicalName: stripPackagingQualifiers(row.canonical.canonicalName),
        displayName: stripPackagingQualifiers(row.canonical.displayName),
        aliases: strippedAliases,
        hasStoreItem: true,
      });
    }

    const storeItemById = new Map(
      catalogRows.map((row) => [row.storeItem.id, row.storeItem])
    );

    const strictMatch = matchPantryCanonicalByName(
      [input.displayName],
      strictCandidates
    );
    const strippedQuery = stripPackagingQualifiers(input.displayName);
    const matchedCandidate =
      strictMatch ??
      (strippedQuery
        ? matchPantryCanonicalByName(
            [input.displayName, strippedQuery],
            strippedCandidates
          )
        : null);

    if (matchedCandidate) {
      const matchedStoreItem = storeItemById.get(matchedCandidate.id);
      if (matchedStoreItem) {
        return {
          canonicalIngredientId: matchedStoreItem.canonicalIngredientId,
          storeItemId: matchedStoreItem.id,
          aisleId: explicitAisleId ?? matchedStoreItem.aisleId,
          packageLabel: matchedStoreItem.packageLabel,
          unitPriceCents: matchedStoreItem.priceCents,
          isUnpriced: 0,
          matchedVia: "catalog_match",
        };
      }
    }
  }

  // Tier 4: Fallback to prior receipt line items in this store
  if (input.displayName.trim()) {
    const tripLines = db
      .select({
        item: groceryTripItems,
      })
      .from(groceryTripItems)
      .innerJoin(groceryTrips, eq(groceryTripItems.tripId, groceryTrips.id))
      .where(eq(groceryTrips.storeId, storeId))
      .orderBy(desc(groceryTrips.tripDate), desc(groceryTrips.createdAt))
      .all();

    if (tripLines.length > 0) {
      const normQueryReceipt = normalizeReceiptLabel(input.displayName);
      let matchedLine =
        tripLines.find(
          ({ item }) => normalizeReceiptLabel(item.rawReceiptLabel) === normQueryReceipt
        )?.item ?? null;

      if (!matchedLine) {
        const lineCandidates: CanonicalMatchCandidate[] = tripLines.map(
          ({ item }) => ({
            id: item.id,
            canonicalName: item.rawReceiptLabel,
            displayName: item.rawReceiptLabel,
            aliases: [],
          })
        );
        const lineMatch = matchPantryCanonicalByName(
          [input.displayName],
          lineCandidates
        );
        if (lineMatch) {
          matchedLine =
            tripLines.find(({ item }) => item.id === lineMatch.id)?.item ?? null;
        }
      }

      if (matchedLine) {
        if (matchedLine.storeItemId) {
          const linkedStoreItem = db
            .select()
            .from(storeItems)
            .where(eq(storeItems.id, matchedLine.storeItemId))
            .get();
          if (linkedStoreItem && linkedStoreItem.storeId === storeId) {
            return {
              canonicalIngredientId: linkedStoreItem.canonicalIngredientId,
              storeItemId: linkedStoreItem.id,
              aisleId: explicitAisleId ?? linkedStoreItem.aisleId,
              packageLabel: linkedStoreItem.packageLabel,
              unitPriceCents: linkedStoreItem.priceCents,
              isUnpriced: 0,
              matchedVia: "receipt_history",
            };
          }
        }

        const histPrice =
          matchedLine.unitPriceCents ??
          (matchedLine.quantity > 1
            ? Math.round(matchedLine.priceCents / matchedLine.quantity)
            : matchedLine.priceCents);

        if (histPrice > 0) {
          return {
            canonicalIngredientId: input.canonicalIngredientId ?? null,
            storeItemId: null,
            aisleId: explicitAisleId ?? fallbackAisleId ?? null,
            packageLabel: defaultPackageLabel,
            unitPriceCents: histPrice,
            isUnpriced: 0,
            matchedVia: "receipt_history",
          };
        }
      }
    }
  }

  // Tier 5: Truly unpriced unless caller provided an explicit positive unitPriceCents
  const explicitCents =
    typeof input.unitPriceCents === "number" &&
    Number.isFinite(input.unitPriceCents) &&
    input.unitPriceCents > 0
      ? Math.round(input.unitPriceCents)
      : 0;

  return {
    canonicalIngredientId: input.canonicalIngredientId ?? null,
    storeItemId: null,
    aisleId: explicitAisleId ?? fallbackAisleId ?? null,
    packageLabel: defaultPackageLabel,
    unitPriceCents: explicitCents,
    isUnpriced: explicitCents > 0 ? 0 : 1,
    matchedVia: "none",
  };
}

export interface UpsertStoreCatalogItemParams {
  storeId: string;
  productName: string;
  canonicalName?: string | null;
  aisleId?: string | null;
  packageLabel?: string | null;
  packageQty?: number | null;
  packageUnit?: StoreUnit | null;
  priceCents: number;
  priceSource: "manual" | "receipt";
  receiptAlias?: string | null;
  existingCanonicalIngredientId?: string | null;
  now?: string;
}

export interface UpsertStoreCatalogItemResult {
  storeItem: typeof storeItems.$inferSelect;
  canonicalId: string;
  canonicalName: string;
  displayName: string;
  created: boolean;
  learnedAlias: boolean;
}

type DbTransaction = Parameters<
  Parameters<BetterSQLite3Database<typeof schema>["transaction"]>[0]
>[0];

/**
 * Finds or creates a canonical ingredient and store catalog item inside an
 * active transaction, updating price/aisle/aliases and linking unlinked recipe rows.
 */
export function upsertStoreCatalogItemTx(
  tx: DbTransaction,
  params: UpsertStoreCatalogItemParams
): UpsertStoreCatalogItemResult {
  const now = params.now ?? new Date().toISOString();
  const cleanProductName = params.productName.trim().replace(/\s+/g, " ");
  const normCanonical = (
    params.canonicalName?.trim() || cleanProductName
  )
    .toLowerCase()
    .replace(/\s+/g, " ");
  const displayName = toDisplayName(cleanProductName || normCanonical);

  const explicitAisle = params.aisleId
    ? tx
        .select()
        .from(aisles)
        .where(
          and(eq(aisles.id, params.aisleId), eq(aisles.storeId, params.storeId))
        )
        .get()
    : undefined;

  const targetAisle =
    explicitAisle ??
    tx
      .select()
      .from(aisles)
      .where(eq(aisles.storeId, params.storeId))
      .orderBy(asc(aisles.sortOrder))
      .limit(1)
      .get();

  if (!targetAisle) {
    throw new Error(`No aisles found for store ${params.storeId}`);
  }

  let canonical = params.existingCanonicalIngredientId
    ? tx
        .select()
        .from(canonicalIngredients)
        .where(
          eq(canonicalIngredients.id, params.existingCanonicalIngredientId)
        )
        .get()
    : undefined;

  if (!canonical) {
    canonical = tx
      .select()
      .from(canonicalIngredients)
      .where(eq(canonicalIngredients.canonicalName, normCanonical))
      .get();
  }

  if (!canonical) {
    const canonicalId = crypto.randomUUID();
    tx.insert(canonicalIngredients)
      .values({
        id: canonicalId,
        canonicalName: normCanonical,
        displayName,
        category: "Other",
        defaultUnit: params.packageUnit ?? "each",
        aliasesJson: JSON.stringify([normCanonical]),
      })
      .run();
    canonical = tx
      .select()
      .from(canonicalIngredients)
      .where(eq(canonicalIngredients.id, canonicalId))
      .get()!;
  }

  const normAlias = params.receiptAlias?.trim()
    ? normalizeReceiptLabel(params.receiptAlias)
    : null;
  const priceCents = Math.max(0, Math.round(params.priceCents));

  const existingItems = tx
    .select()
    .from(storeItems)
    .where(
      and(
        eq(storeItems.storeId, params.storeId),
        eq(storeItems.canonicalIngredientId, canonical.id)
      )
    )
    .all();

  const existingStoreItem = pickPreferredStoreItem(existingItems);

  if (existingStoreItem) {
    const existingAliases = parseJsonStringArray(
      existingStoreItem.receiptAliasesJson
    );
    const hasAlias =
      normAlias !== null &&
      existingAliases.some((a) => normalizeReceiptLabel(a) === normAlias);
    let learnedAlias = false;

    const patch: Partial<typeof storeItems.$inferInsert> = {
      priceCents,
      priceSource: params.priceSource,
      lastPriceUpdatedAt: now,
    };
    if (explicitAisle) {
      patch.aisleId = explicitAisle.id;
    }
    if (normAlias && !hasAlias) {
      existingAliases.push(normAlias);
      patch.receiptAliasesJson = JSON.stringify(existingAliases);
      learnedAlias = true;
    }

    tx.update(storeItems)
      .set(patch)
      .where(eq(storeItems.id, existingStoreItem.id))
      .run();

    const updatedStoreItem = tx
      .select()
      .from(storeItems)
      .where(eq(storeItems.id, existingStoreItem.id))
      .get()!;

    return {
      storeItem: updatedStoreItem,
      canonicalId: canonical.id,
      canonicalName: canonical.canonicalName,
      displayName: canonical.displayName,
      created: false,
      learnedAlias,
    };
  }

  const storeItemId = crypto.randomUUID();
  const packageQty =
    typeof params.packageQty === "number" &&
    Number.isFinite(params.packageQty) &&
    params.packageQty > 0
      ? params.packageQty
      : 1;
  const packageUnit = params.packageUnit ?? "each";
  const packageLabel = params.packageLabel?.trim() || "1 item";

  tx.insert(storeItems)
    .values({
      id: storeItemId,
      storeId: params.storeId,
      aisleId: targetAisle.id,
      canonicalIngredientId: canonical.id,
      productName: cleanProductName || canonical.displayName,
      packageLabel,
      packageQty,
      packageUnit,
      priceCents,
      isPreferred: 1,
      priceSource: params.priceSource,
      receiptAliasesJson: JSON.stringify(normAlias ? [normAlias] : []),
      lastPriceUpdatedAt: now,
    })
    .run();

  // Link any existing unlinked recipe ingredients matching this canonical name
  const unlinkedRecipeIngs = tx
    .select()
    .from(recipeIngredients)
    .where(isNull(recipeIngredients.canonicalIngredientId))
    .all();

  for (const ing of unlinkedRecipeIngs) {
    if (
      ing.canonicalNameFallback.trim().toLowerCase().replace(/\s+/g, " ") ===
      canonical.canonicalName
    ) {
      tx.update(recipeIngredients)
        .set({ canonicalIngredientId: canonical.id })
        .where(eq(recipeIngredients.id, ing.id))
        .run();
    }
  }

  const insertedStoreItem = tx
    .select()
    .from(storeItems)
    .where(eq(storeItems.id, storeItemId))
    .get()!;

  return {
    storeItem: insertedStoreItem,
    canonicalId: canonical.id,
    canonicalName: canonical.canonicalName,
    displayName: canonical.displayName,
    created: true,
    learnedAlias: Boolean(normAlias),
  };
}

export interface PropagateStoreItemUpdateParams {
  storeId: string;
  storeItemId: string;
  canonicalIngredientId?: string | null;
  displayName?: string | null;
  canonicalName?: string | null;
  priceCents?: number;
  aisleId?: string | null;
  onlyFillMissingAisle?: boolean;
  packageLabel?: string | null;
  excludeShoppingListItemId?: string | null;
  now?: string;
}

const PLACEHOLDER_PACKAGE_LABELS = new Set([
  "",
  "1 item",
  "1 unit",
  "unpriced (tap to add)",
]);

/**
 * Updates unchecked items on active shopping lists for `storeId` when a store
 * catalog item's price, aisle, or package label changes, and recomputes list totals.
 */
export function propagateStoreItemUpdateToActiveListsTx(
  tx: DbTransaction,
  params: PropagateStoreItemUpdateParams
): number {
  const now = params.now ?? new Date().toISOString();
  const activeLists = tx
    .select()
    .from(shoppingLists)
    .where(
      and(
        eq(shoppingLists.storeId, params.storeId),
        eq(shoppingLists.status, "active")
      )
    )
    .all();

  if (activeLists.length === 0) return 0;

  const normCanonical = params.canonicalName
    ?.trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  const normDisplay = params.displayName
    ?.trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

  let updatedItemsCount = 0;

  for (const list of activeLists) {
    const items = tx
      .select()
      .from(shoppingListItems)
      .where(
        and(
          eq(shoppingListItems.shoppingListId, list.id),
          eq(shoppingListItems.isDismissed, 0)
        )
      )
      .all();

    let listTouched = false;

    for (const item of items) {
      if (item.isChecked === 1) continue;
      if (
        params.excludeShoppingListItemId &&
        item.id === params.excludeShoppingListItemId
      ) {
        continue;
      }

      const matchedByStoreId = item.storeItemId === params.storeItemId;
      const matchedByCanonicalId =
        item.storeItemId === null &&
        Boolean(params.canonicalIngredientId) &&
        item.canonicalIngredientId === params.canonicalIngredientId;
      const itemNormName = item.displayName
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");
      const matchedByUnpricedName =
        item.storeItemId === null &&
        (item.isUnpriced === 1 || item.unitPriceCents === 0) &&
        ((Boolean(normCanonical) && itemNormName === normCanonical) ||
          (Boolean(normDisplay) && itemNormName === normDisplay));

      if (!matchedByStoreId && !matchedByCanonicalId && !matchedByUnpricedName) {
        continue;
      }

      const nextUnitPriceCents =
        params.priceCents !== undefined ? params.priceCents : item.unitPriceCents;
      const nextLineTotalCents = item.packagesToBuy * nextUnitPriceCents;
      const nextIsUnpriced = nextUnitPriceCents > 0 ? 0 : item.isUnpriced;
      const nextAisleId =
        params.aisleId !== undefined &&
        params.aisleId &&
        (!params.onlyFillMissingAisle || !item.aisleId)
          ? params.aisleId
          : item.aisleId;

      const isPlaceholderLabel = PLACEHOLDER_PACKAGE_LABELS.has(
        item.packageLabel.trim().toLowerCase()
      );
      const nextPackageLabel =
        params.packageLabel !== undefined &&
        params.packageLabel &&
        (isPlaceholderLabel || matchedByStoreId)
          ? params.packageLabel
          : item.packageLabel;

      tx.update(shoppingListItems)
        .set({
          storeItemId: params.storeItemId,
          canonicalIngredientId:
            params.canonicalIngredientId ?? item.canonicalIngredientId,
          unitPriceCents: nextUnitPriceCents,
          lineTotalCents: nextLineTotalCents,
          isUnpriced: nextIsUnpriced,
          aisleId: nextAisleId,
          packageLabel: nextPackageLabel,
          updatedAt: now,
        })
        .where(eq(shoppingListItems.id, item.id))
        .run();

      item.lineTotalCents = nextLineTotalCents;
      listTouched = true;
      updatedItemsCount++;
    }

    if (listTouched) {
      const nextTotal = items.reduce((sum, i) => sum + i.lineTotalCents, 0);
      tx.update(shoppingLists)
        .set({ estimatedCheckoutCents: nextTotal, updatedAt: now })
        .where(eq(shoppingLists.id, list.id))
        .run();
    }
  }

  return updatedItemsCount;
}

export interface UnlinkedShopItemCandidate {
  id: string;
  displayName: string;
  aisleId: string | null;
}

function tokenizeReceiptWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2)
  );
}

/**
 * Matches an unmatched receipt line against unlinked manual items on the active
 * shopping list so newly purchased manual items can be promoted to the catalog.
 */
export function matchUnmatchedReceiptLineToShopItems(
  rawLabel: string,
  suggestedCanonicalName: string | undefined,
  unlinkedShopItems: UnlinkedShopItemCandidate[]
): UnlinkedShopItemCandidate | null {
  if (unlinkedShopItems.length === 0) return null;

  const candidates: CanonicalMatchCandidate[] = unlinkedShopItems.map(
    (item) => ({
      id: item.id,
      canonicalName: item.displayName,
      displayName: item.displayName,
      aliases: [],
    })
  );

  const queryNames = [suggestedCanonicalName?.trim() || "", rawLabel].filter(
    Boolean
  );
  const direct = matchPantryCanonicalByName(queryNames, candidates);
  if (direct) {
    return unlinkedShopItems.find((i) => i.id === direct.id) ?? null;
  }

  const labelTokens = tokenizeReceiptWords(rawLabel);
  if (labelTokens.size === 0) return null;

  const suggestedNorm = suggestedCanonicalName?.trim().toLowerCase() ?? "";
  let best: UnlinkedShopItemCandidate | null = null;
  let bestScore = 0;

  for (const item of unlinkedShopItems) {
    let score = 0;
    const itemNorm = item.displayName.trim().toLowerCase();
    if (suggestedNorm && itemNorm === suggestedNorm) {
      score = 1;
    } else {
      const itemTokens = tokenizeReceiptWords(item.displayName);
      let overlap = 0;
      for (const tok of labelTokens) {
        if (itemTokens.has(tok)) {
          overlap += 1;
        } else {
          for (const it of itemTokens) {
            if (
              (it.startsWith(tok) && tok.length >= 3) ||
              (tok.startsWith(it) && it.length >= 3)
            ) {
              overlap += 0.6;
              break;
            }
          }
        }
      }
      score = overlap / labelTokens.size;
    }

    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return best && bestScore >= 0.5 ? best : null;
}
