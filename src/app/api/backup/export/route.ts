import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { exportStowBackup } from "@/lib/backup/service";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const includeApiKeyParam = url.searchParams.get("includeApiKey");
    const includeUploadsParam = url.searchParams.get("includeUploads");

    const includeApiKey =
      includeApiKeyParam === "1" || includeApiKeyParam === "true";
    const includeUploads =
      includeUploadsParam !== "0" && includeUploadsParam !== "false";

    const db = getDb();
    const backup = exportStowBackup(db, { includeApiKey, includeUploads });
    const dateStamp = backup.exportedAt.slice(0, 10);

    return new NextResponse(JSON.stringify(backup, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="stow-backup-${dateStamp}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to export backup" },
      { status: 500 }
    );
  }
}
