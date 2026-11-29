import { describe, expect, it } from "vitest";
import { loadBundledStoreTemplates } from "@/lib/stores/loader";
import { StoreTemplateSchema } from "@/lib/stores/schema";

describe("Store JSON Schema & Community Seeds", () => {
  it("validates all bundled /stores/*.json files including Woodman's Altoona", () => {
    const templates = loadBundledStoreTemplates();
    expect(templates.length).toBeGreaterThanOrEqual(1);

    const woodmans = templates.find((t) => t.slug === "woodmans-altoona-wi");
    expect(woodmans).toBeDefined();
    expect(woodmans!.aisleCount).toBe(14);
    expect(woodmans!.itemCount).toBeGreaterThanOrEqual(60);

    const parsed = StoreTemplateSchema.safeParse(woodmans!.template);
    expect(parsed.success).toBe(true);
  });

  it("rejects store JSON with dangling aisleCode, negative prices, or duplicate aisle codes", () => {
    const invalid = {
      schemaVersion: "1.0.0",
      metadata: {
        slug: "Invalid Slug!",
        name: "Test Store",
        location: "Nowhere, WI",
        currency: "USD",
      },
      aisles: [
        { code: "produce", name: "Produce", sortOrder: 10 },
        { code: "produce", name: "Produce Duplicate", sortOrder: 20 },
      ],
      items: [
        {
          canonicalName: "milk",
          displayName: "Milk",
          category: "Dairy",
          aisleCode: "nonexistent-aisle",
          productName: "Milk",
          packageLabel: "1 gallon",
          packageQty: 1,
          packageUnit: "gallon",
          priceCents: -50,
        },
      ],
    };

    const result = StoreTemplateSchema.safeParse(invalid);
    expect(result.success).toBe(false);
    if (!result.success) {
      const messages = result.error.issues.map((i) => i.message).join(" | ");
      expect(messages).toContain("kebab-case");
      expect(messages).toContain("Duplicate aisle code");
      expect(messages).toContain("unknown aisleCode");
    }
  });
});
