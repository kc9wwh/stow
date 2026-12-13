import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import {
  aisles,
  canonicalIngredients,
  shoppingListItems,
  shoppingLists,
  storeItems,
} from "@/db/schema";
import { getAIProvider, getAIProviderStatus } from "@/lib/ai";
import { formatAIErrorMessage } from "@/lib/ai/types";
import {
  matchReceiptLineToCatalog,
  type CatalogMatchCandidate,
} from "@/lib/receipts/matcher";
import { normalizeReceiptPriceForCatalog } from "@/lib/receipts/pricing";
import { matchUnmatchedReceiptLineToShopItems } from "@/lib/shopping/manual-pricing";
import { getActiveStore } from "@/lib/stores/active";

const ScanReceiptSchema = z.object({
  shoppingListId: z.string().nullable().optional(),
  images: z
    .array(
      z.object({
        base64: z.string().min(1),
        mimeType: z.string().default("image/jpeg"),
      })
    )
    .default([]),
});

export async function POST(req: Request) {
  try {
    const body = ScanReceiptSchema.parse(await req.json());
    const db = getDb();
    const store = getActiveStore(db);
    const ai = getAIProvider(db);
    const aiStatus = getAIProviderStatus(db);

    if (body.images.length === 0 && !aiStatus.isMock) {
      return NextResponse.json(
        { error: "Please attach a receipt photo to scan with Gemini." },
        { status: 400 }
      );
    }

    const rows = db
      .select({
        item: storeItems,
        canonical: canonicalIngredients,
      })
      .from(storeItems)
      .innerJoin(
        canonicalIngredients,
        eq(storeItems.canonicalIngredientId, canonicalIngredients.id)
      )
      .where(eq(storeItems.storeId, store.id))
      .all();

    const catalog: CatalogMatchCandidate[] = rows.map(({ item, canonical }) => ({
      storeItemId: item.id,
      productName: item.productName,
      packageLabel: item.packageLabel,
      packageQty: item.packageQty,
      packageUnit: item.packageUnit,
      priceCents: item.priceCents,
      canonicalName: canonical.canonicalName,
      displayName: canonical.displayName,
      aliases: (() => {
        try {
          return JSON.parse(canonical.aliasesJson) as string[];
        } catch {
          return [];
        }
      })(),
      receiptAliases: (() => {
        try {
          return JSON.parse(item.receiptAliasesJson) as string[];
        } catch {
          return [];
        }
      })(),
    }));

    const scanResult = await ai.scanReceiptPhoto(
      body.images,
      catalog.map((c) => ({
        storeItemId: c.storeItemId,
        productName: c.productName,
        canonicalName: c.canonicalName,
        priceCents: c.priceCents,
        receiptAliases: c.receiptAliases,
      }))
    );

    const storeAisles = db
      .select()
      .from(aisles)
      .where(eq(aisles.storeId, store.id))
      .orderBy(asc(aisles.sortOrder))
      .all();

    const targetListId = body.shoppingListId
      ? db
          .select({ id: shoppingLists.id })
          .from(shoppingLists)
          .where(eq(shoppingLists.id, body.shoppingListId))
          .get()?.id ?? null
      : db
          .select({ id: shoppingLists.id })
          .from(shoppingLists)
          .where(
            and(
              eq(shoppingLists.storeId, store.id),
              eq(shoppingLists.status, "active")
            )
          )
          .orderBy(desc(shoppingLists.updatedAt))
          .limit(1)
          .get()?.id ?? null;

    const unlinkedShopItems = targetListId
      ? db
          .select({
            id: shoppingListItems.id,
            displayName: shoppingListItems.displayName,
            aisleId: shoppingListItems.aisleId,
          })
          .from(shoppingListItems)
          .where(
            and(
              eq(shoppingListItems.shoppingListId, targetListId),
              isNull(shoppingListItems.storeItemId),
              eq(shoppingListItems.isDismissed, 0)
            )
          )
          .all()
      : [];

    const matchedLines = scanResult.lineItems.map((line) => {
      const match = matchReceiptLineToCatalog(
        line.rawLabel,
        line.suggestedCanonicalName,
        catalog
      );
      const normalized = normalizeReceiptPriceForCatalog(
        {
          pricingBasis: line.pricingBasis,
          quantity: line.quantity,
          priceCents: line.priceCents,
          unitPriceCents: line.unitPriceCents ?? null,
          weight: line.weight ?? null,
        },
        match.matchedStoreItemId &&
          match.matchedPackageQty !== null &&
          match.matchedPackageUnit !== null
          ? {
              packageQty: match.matchedPackageQty,
              packageUnit: match.matchedPackageUnit,
            }
          : null
      );
      const suggestedShoppingListItem =
        match.matchedStoreItemId === null
          ? matchUnmatchedReceiptLineToShopItems(
              line.rawLabel,
              line.suggestedCanonicalName,
              unlinkedShopItems
            )
          : null;

      return {
        ...line,
        ...match,
        pricingBasis: normalized.pricingBasis,
        unitPriceCents: normalized.effectiveUnitPriceCents,
        weight: normalized.effectiveWeight,
        normalizedCatalogPriceCents: normalized.catalogPriceCents,
        priceConversionWarning: normalized.warning,
        suggestedShoppingListItem,
      };
    });

    return NextResponse.json({
      result: {
        ...scanResult,
        lineItems: matchedLines,
      },
      catalogOptions: catalog.map((c) => ({
        storeItemId: c.storeItemId,
        productName: c.productName,
        packageLabel: c.packageLabel,
        packageQty: c.packageQty,
        packageUnit: c.packageUnit,
        priceCents: c.priceCents,
      })),
      aisles: storeAisles.map((a) => ({
        id: a.id,
        name: a.name,
        aisleNumber: a.aisleNumber,
      })),
      aiStatus,
    });
  } catch (err) {
    console.error("[/api/ai/scan-receipt] failed:", err);
    return NextResponse.json(
      { error: formatAIErrorMessage(err, "Receipt scan failed") },
      { status: 400 }
    );
  }
}
