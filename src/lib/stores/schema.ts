import { z } from "zod";

export const STORE_UNITS = [
  "tsp",
  "tbsp",
  "fl_oz",
  "cup",
  "pint",
  "quart",
  "gallon",
  "ml",
  "l",
  "oz",
  "lb",
  "g",
  "kg",
  "each",
  "clove",
  "bunch",
  "can",
  "jar",
  "pack",
  "loaf",
  "bottle",
  "bag",
  "box",
  "stick",
] as const;

export type StoreUnit = (typeof STORE_UNITS)[number];

export const CATEGORY_GROUPS = [
  "fresh",
  "specialty",
  "dry",
  "frozen",
  "cold",
  "beverages",
  "nonfood",
  "other",
] as const;

export const StoreMetadataSchema = z.object({
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase kebab-case"),
  name: z.string().min(1, "Store name is required"),
  location: z.string().min(1, "Store location is required"),
  address: z.string().optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code")
    .default("USD"),
  maintainer: z.string().optional(),
  notes: z.string().optional(),
});

export const StoreAisleSchema = z.object({
  code: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Aisle code must be lowercase kebab-case"),
  name: z.string().min(1, "Aisle name is required"),
  aisleNumber: z.string().optional(),
  sortOrder: z.number().int("sortOrder must be an integer"),
  categoryGroup: z.enum(CATEGORY_GROUPS).optional().default("other"),
});

export const StoreItemTemplateSchema = z.object({
  canonicalName: z.string().min(1, "canonicalName is required"),
  displayName: z.string().min(1, "displayName is required"),
  category: z.string().min(1, "category is required"),
  aisleCode: z.string().min(1, "aisleCode is required"),
  productName: z.string().min(1, "productName is required"),
  packageLabel: z.string().min(1, "packageLabel is required"),
  packageQty: z.number().positive("packageQty must be > 0"),
  packageUnit: z.enum(STORE_UNITS),
  priceCents: z.number().int("priceCents must be an integer").min(0, "priceCents must be >= 0"),
  gramsPerCup: z.number().positive().optional(),
  gramsPerEach: z.number().positive().optional(),
  aliases: z.array(z.string().min(1)).optional().default([]),
  receiptAliases: z.array(z.string().min(1)).optional().default([]),
});

export const StoreTemplateSchema = z
  .object({
    schemaVersion: z
      .string()
      .regex(/^1\.\d+\.\d+$/, "schemaVersion must be 1.x.x SemVer"),
    metadata: StoreMetadataSchema,
    aisles: z.array(StoreAisleSchema).min(1, "Store must define at least one aisle"),
    items: z.array(StoreItemTemplateSchema),
  })
  .superRefine((data, ctx) => {
    const aisleCodes = new Set<string>();
    data.aisles.forEach((aisle, idx) => {
      if (aisleCodes.has(aisle.code)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate aisle code "${aisle.code}"`,
          path: ["aisles", idx, "code"],
        });
      }
      aisleCodes.add(aisle.code);
    });

    const seenKeys = new Set<string>();
    data.items.forEach((item, idx) => {
      if (!aisleCodes.has(item.aisleCode)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Item "${item.displayName}" references unknown aisleCode "${item.aisleCode}"`,
          path: ["items", idx, "aisleCode"],
        });
      }
      const key = `${item.canonicalName.trim().toLowerCase()}::${item.packageLabel.trim().toLowerCase()}`;
      if (seenKeys.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate item entry for "${item.canonicalName}" (${item.packageLabel})`,
          path: ["items", idx, "canonicalName"],
        });
      }
      seenKeys.add(key);
    });
  });

export type StoreTemplate = z.infer<typeof StoreTemplateSchema>;
export type StoreAisleTemplate = z.infer<typeof StoreAisleSchema>;
export type StoreItemTemplate = z.infer<typeof StoreItemTemplateSchema>;
