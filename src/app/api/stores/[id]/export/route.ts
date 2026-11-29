import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { exportStoreToTemplate } from "@/lib/stores/importer";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = getDb();
    const template = exportStoreToTemplate(db, id);
    const json = JSON.stringify(template, null, 2);

    return new NextResponse(json, {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${template.metadata.slug}.json"`,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to export store" },
      { status: 404 }
    );
  }
}
