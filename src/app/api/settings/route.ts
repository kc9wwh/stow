import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { appSettings } from "@/db/schema";
import { getAIProviderStatus } from "@/lib/ai";
import { getActiveStore } from "@/lib/stores/active";

const PatchSettingsSchema = z.object({
  geminiApiKey: z.string().optional(),
  clearGeminiApiKey: z.boolean().optional(),
  geminiModel: z.string().min(1).optional(),
  aiProvider: z.enum(["gemini", "mock"]).optional(),
  primaryStoreId: z.string().min(1).optional(),
});

function upsertSetting(db: ReturnType<typeof getDb>, key: string, value: string) {
  const now = new Date().toISOString();
  db.insert(appSettings)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value, updatedAt: now },
    })
    .run();
}

export async function GET() {
  const db = getDb();
  const ai = getAIProviderStatus(db);
  const store = getActiveStore(db);
  return NextResponse.json({
    ai,
    primaryStore: {
      id: store.id,
      slug: store.slug,
      name: store.name,
      location: store.location,
    },
  });
}

export async function PATCH(req: Request) {
  try {
    const body = PatchSettingsSchema.parse(await req.json());
    const db = getDb();

    if (body.clearGeminiApiKey) {
      db.delete(appSettings).where(eq(appSettings.key, "gemini_api_key")).run();
    } else if (body.geminiApiKey !== undefined) {
      const trimmed = body.geminiApiKey.trim();
      if (trimmed) {
        upsertSetting(db, "gemini_api_key", trimmed);
      } else {
        db.delete(appSettings).where(eq(appSettings.key, "gemini_api_key")).run();
      }
    }

    if (body.geminiModel !== undefined) {
      upsertSetting(db, "gemini_model", body.geminiModel.trim());
    }

    if (body.aiProvider !== undefined) {
      upsertSetting(db, "ai_provider", body.aiProvider);
    }

    if (body.primaryStoreId !== undefined) {
      upsertSetting(db, "primary_store_id", body.primaryStoreId);
    }

    return NextResponse.json({
      ok: true,
      ai: getAIProviderStatus(db),
      primaryStore: getActiveStore(db),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid settings payload" },
      { status: 400 }
    );
  }
}
