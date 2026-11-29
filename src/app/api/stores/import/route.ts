import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { importStoreTemplate } from "@/lib/stores/importer";
import { loadBundledStoreBySlug } from "@/lib/stores/loader";

const ImportRequestSchema = z.object({
  bundledSlug: z.string().optional(),
  template: z.unknown().optional(),
  setPrimary: z.boolean().default(true),
});

export async function POST(req: Request) {
  try {
    const body = ImportRequestSchema.parse(await req.json());
    const db = getDb();

    let rawTemplate: unknown = body.template;
    let sourceTemplate: string | undefined;

    if (body.bundledSlug) {
      const bundled = loadBundledStoreBySlug(body.bundledSlug);
      if (!bundled) {
        return NextResponse.json(
          { error: `Bundled store template "${body.bundledSlug}" not found` },
          { status: 404 }
        );
      }
      rawTemplate = bundled;
      sourceTemplate = `${body.bundledSlug}.json`;
    }

    if (!rawTemplate) {
      return NextResponse.json(
        { error: "Provide either bundledSlug or a store JSON template" },
        { status: 400 }
      );
    }

    const result = importStoreTemplate(db, rawTemplate, {
      setPrimary: body.setPrimary,
      sourceTemplate,
    });

    return NextResponse.json({ ok: true, imported: result }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to import store JSON" },
      { status: 400 }
    );
  }
}
