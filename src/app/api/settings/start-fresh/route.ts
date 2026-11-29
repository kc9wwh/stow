import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { clearDemoDataAndStartFresh } from "@/db/seed";

export async function POST() {
  try {
    const db = getDb();
    const result = clearDemoDataAndStartFresh(db);
    return NextResponse.json({
      ok: true,
      leaderUserId: result.leaderUserId,
      message: "Demo recipes, plans, pantry items, and sample profiles cleared.",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to reset demo data" },
      { status: 500 }
    );
  }
}
