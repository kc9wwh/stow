import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { getAIProvider, getAIProviderStatus, getStoreCanonicalHints } from "@/lib/ai";
import { formatAIErrorMessage } from "@/lib/ai/types";

const ParseTextSchema = z.object({
  rawText: z.string().trim().min(5, "Please paste recipe text to parse"),
});

export async function POST(req: Request) {
  try {
    const body = ParseTextSchema.parse(await req.json());
    const db = getDb();
    const ai = getAIProvider(db);
    const aiStatus = getAIProviderStatus(db);

    const canonicalHints = getStoreCanonicalHints(db);
    const recipe = await ai.parseRecipeFromText(
      body.rawText,
      undefined,
      canonicalHints
    );
    return NextResponse.json({ recipe, aiStatus });
  } catch (err) {
    console.error("[/api/ai/parse-text] failed:", err);
    return NextResponse.json(
      { error: formatAIErrorMessage(err, "Text recipe parsing failed") },
      { status: 400 }
    );
  }
}
