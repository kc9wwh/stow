import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { getAIProvider, getAIProviderStatus } from "@/lib/ai";
import { formatAIErrorMessage } from "@/lib/ai/types";

const ScanPantrySchema = z.object({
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
    const body = ScanPantrySchema.parse(await req.json());
    const db = getDb();
    const ai = getAIProvider(db);
    const aiStatus = getAIProviderStatus(db);

    if (body.images.length === 0 && !aiStatus.isMock) {
      return NextResponse.json(
        { error: "Please attach at least one photo to scan with Gemini." },
        { status: 400 }
      );
    }

    const result = await ai.scanPantryPhoto(body.images);
    return NextResponse.json({ result, aiStatus });
  } catch (err) {
    console.error("[/api/ai/scan-pantry] failed:", err);
    return NextResponse.json(
      { error: formatAIErrorMessage(err, "Pantry scan failed") },
      { status: 400 }
    );
  }
}
