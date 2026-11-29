import fs from "node:fs";
import path from "node:path";
import { StoreTemplateSchema, type StoreTemplate } from "./schema";

export interface BundledStoreSummary {
  filename: string;
  slug: string;
  name: string;
  location: string;
  itemCount: number;
  aisleCount: number;
  template: StoreTemplate;
}

export function getStoresDirectory(): string {
  return path.join(process.cwd(), "stores");
}

export function loadBundledStoreTemplates(): BundledStoreSummary[] {
  const dir = getStoresDirectory();
  if (!fs.existsSync(dir)) return [];

  const files = fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".json") && file !== "store.schema.json")
    .sort();

  const templates: BundledStoreSummary[] = [];

  for (const filename of files) {
    const fullPath = path.join(dir, filename);
    const raw = JSON.parse(fs.readFileSync(fullPath, "utf-8"));
    const parsed = StoreTemplateSchema.parse(raw);
    templates.push({
      filename,
      slug: parsed.metadata.slug,
      name: parsed.metadata.name,
      location: parsed.metadata.location,
      itemCount: parsed.items.length,
      aisleCount: parsed.aisles.length,
      template: parsed,
    });
  }

  return templates;
}

export function loadBundledStoreBySlug(slug: string): StoreTemplate | null {
  const all = loadBundledStoreTemplates();
  const match = all.find((entry) => entry.slug === slug);
  return match ? match.template : null;
}
