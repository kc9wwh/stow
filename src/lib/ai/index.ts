import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import { appSettings, canonicalIngredients, storeItems } from "@/db/schema";
import { getActiveStore } from "@/lib/stores/active";
import { GeminiAIProvider } from "./gemini";
import { MockAIProvider } from "./mock";
import type { AIProvider } from "./types";

export interface AIProviderStatus {
  providerId: "gemini" | "mock";
  displayName: string;
  isMock: boolean;
  keySource: "settings" | "env" | "none";
  maskedKey: string | null;
  model: string;
}

function maskApiKey(key: string): string {
  if (key.length <= 8) return "••••••••";
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function getSetting(
  db: BetterSQLite3Database<typeof schema>,
  key: string
): string | null {
  const row = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .get();
  return row?.value ?? null;
}

export function getAIProviderStatus(
  db: BetterSQLite3Database<typeof schema>
): AIProviderStatus {
  const dbKey = getSetting(db, "gemini_api_key")?.trim() || "";
  const envKey = process.env.GEMINI_API_KEY?.trim() || "";
  const forcedProvider = getSetting(db, "ai_provider");
  const model =
    getSetting(db, "gemini_model")?.trim() ||
    process.env.GEMINI_MODEL?.trim() ||
    "gemini-2.5-flash";

  const activeKey = dbKey || envKey;
  const keySource: "settings" | "env" | "none" = dbKey
    ? "settings"
    : envKey
      ? "env"
      : "none";

  if (forcedProvider === "mock" || !activeKey) {
    const mock = new MockAIProvider();
    return {
      providerId: "mock",
      displayName: mock.displayName,
      isMock: true,
      keySource,
      maskedKey: activeKey ? maskApiKey(activeKey) : null,
      model,
    };
  }

  const gemini = new GeminiAIProvider(activeKey, model);
  return {
    providerId: "gemini",
    displayName: gemini.displayName,
    isMock: false,
    keySource,
    maskedKey: maskApiKey(activeKey),
    model,
  };
}

export function getAIProvider(db: BetterSQLite3Database<typeof schema>): AIProvider {
  const dbKey = getSetting(db, "gemini_api_key")?.trim() || "";
  const envKey = process.env.GEMINI_API_KEY?.trim() || "";
  const forcedProvider = getSetting(db, "ai_provider");
  const model =
    getSetting(db, "gemini_model")?.trim() ||
    process.env.GEMINI_MODEL?.trim() ||
    "gemini-2.5-flash";

  const activeKey = dbKey || envKey;

  if (forcedProvider === "mock" || !activeKey) {
    return new MockAIProvider();
  }

  return new GeminiAIProvider(activeKey, model);
}

export function getStoreCanonicalHints(
  db: BetterSQLite3Database<typeof schema>
): string[] {
  const store = getActiveStore(db);
  const rows = db
    .select({ canonicalName: canonicalIngredients.canonicalName })
    .from(storeItems)
    .innerJoin(
      canonicalIngredients,
      eq(storeItems.canonicalIngredientId, canonicalIngredients.id)
    )
    .where(eq(storeItems.storeId, store.id))
    .all();

  return Array.from(new Set(rows.map((r) => r.canonicalName)));
}
