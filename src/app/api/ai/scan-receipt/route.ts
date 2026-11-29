import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { canonicalIngredients, storeItems } from "@/db/schema";
import { getAIProvider, getAIProviderStatus } from "@/lib/ai";
import { formatAIErrorMessage } from "@/lib/ai/types";
import {
  matchReceiptLineToCatalog,
  type CatalogMatchCandidate,
} from "@/lib/receipts/matcher";
import { getActiveStore } from "@/lib/stores/active";

const ScanReceiptSchema = z.object({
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

    const matchedLines = scanResult.lineItems.map((line) => {
      const match = matchReceiptLineToCatalog(
        line.rawLabel,
        line.suggestedCanonicalName,
        catalog
      );
      return {
        ...line,
        ...match,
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
        priceCents: c.priceCents,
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
