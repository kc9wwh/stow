import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { importStowBackup } from "@/lib/backup/service";

export async function POST(req: Request) {
  try {
    const rawBody = await req.json();
    const db = getDb();
    const summary = importStowBackup(db, rawBody);

    return NextResponse.json({
      ok: true,
      ...summary,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid backup file" },
      { status: 400 }
    );
  }
}
