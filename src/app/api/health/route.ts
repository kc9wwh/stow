import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { getAIProviderStatus } from "@/lib/ai";
import { getWeekStartDaySetting } from "@/lib/settings/week-start";
import { getActiveStore } from "@/lib/stores/active";

export async function GET() {
  try {
    const db = getDb();
    const store = getActiveStore(db);
    const ai = getAIProviderStatus(db);
    const weekStartDay = getWeekStartDaySetting(db);
    return NextResponse.json({
      ok: true,
      activeStore: {
        id: store.id,
        slug: store.slug,
        name: store.name,
        location: store.location,
      },
      ai,
      weekStartDay,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Health check failed" },
      { status: 500 }
    );
  }
}
