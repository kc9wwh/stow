import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { getAIProvider, getAIProviderStatus, getStoreCanonicalHints } from "@/lib/ai";
import { formatAIErrorMessage } from "@/lib/ai/types";

const ExtractRecipeSchema = z.object({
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
    const body = ExtractRecipeSchema.parse(await req.json());
    const db = getDb();
    const ai = getAIProvider(db);
    const aiStatus = getAIProviderStatus(db);

    if (body.images.length === 0 && !aiStatus.isMock) {
      return NextResponse.json(
        { error: "Please attach at least one recipe card photo." },
        { status: 400 }
      );
    }

    const canonicalHints = getStoreCanonicalHints(db);
    const recipe = await ai.extractRecipeFromPhotos(body.images, canonicalHints);
    return NextResponse.json({ recipe, aiStatus });
  } catch (err) {
    console.error("[/api/ai/extract-recipe] failed:", err);
    return NextResponse.json(
      { error: formatAIErrorMessage(err, "Recipe extraction failed") },
      { status: 400 }
    );
  }
}
