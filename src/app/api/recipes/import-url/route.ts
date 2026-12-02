import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { getAIProvider, getAIProviderStatus, getStoreCanonicalHints } from "@/lib/ai";
import { scrapeRecipeFromUrl } from "@/lib/recipes/url-scraper";

const ImportUrlSchema = z.object({
  url: z.string().url("Please enter a valid http/https URL"),
});

export async function POST(req: Request) {
  try {
    const body = ImportUrlSchema.parse(await req.json());
    const db = getDb();
    const ai = getAIProvider(db);
    const aiStatus = getAIProviderStatus(db);
    const canonicalHints = getStoreCanonicalHints(db);

    const { recipe, method } = await scrapeRecipeFromUrl(body.url, ai, canonicalHints);
    return NextResponse.json({
      recipe,
      method,
      sourceUrl: body.url,
      aiStatus,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to import recipe URL" },
      { status: 400 }
    );
  }
}
