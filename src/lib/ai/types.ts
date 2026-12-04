import { z } from "zod";
import { normalizeSectionName } from "@/lib/recipes/sections";

export interface ImageInput {
  base64: string;
  mimeType: string;
}

export interface CatalogHint {
  storeItemId: string;
  productName: string;
  canonicalName: string;
  priceCents: number;
  receiptAliases: string[];
}

export function formatAIErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const causeMsg =
    err.cause && typeof err.cause === "object" && "message" in err.cause
      ? String((err.cause as { message: unknown }).message)
      : null;
  if (causeMsg && !err.message.includes(causeMsg)) {
    return `${err.message}: ${causeMsg}`;
  }
  return err.message || fallback;
}

function parseFlexibleQuantity(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number") {
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (/^\d+\s+\d+\/\d+$/.test(trimmed)) {
      const [whole, frac] = trimmed.split(/\s+/);
      const [num, den] = frac.split("/").map(Number);
      const total = Number(whole) + (den ? num / den : 0);
      return Number.isFinite(total) && total > 0 ? total : null;
    }
    if (/^\d+\/\d+$/.test(trimmed)) {
      const [num, den] = trimmed.split("/").map(Number);
      const total = den ? num / den : 0;
      return Number.isFinite(total) && total > 0 ? total : null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function parseNonNegativeCents(val: unknown): number {
  const num = typeof val === "string" ? Number(val) : typeof val === "number" ? val : 0;
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num);
}

function parseOptionalNonNegativeCents(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = typeof val === "string" ? Number(val) : typeof val === "number" ? val : NaN;
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

function parseOptionalPositiveNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = typeof val === "string" ? Number(val) : typeof val === "number" ? val : NaN;
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

export function parsePricingBasis(val: unknown): "unit" | "per_lb" | "per_oz" {
  if (typeof val !== "string") return "unit";
  const normalized = val.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (
    normalized === "per_lb" ||
    normalized === "lb" ||
    normalized === "lbs" ||
    normalized === "pound" ||
    normalized === "pounds" ||
    normalized === "per_pound" ||
    normalized === "$/lb" ||
    normalized === "usd/lb"
  ) {
    return "per_lb";
  }
  if (
    normalized === "per_oz" ||
    normalized === "oz" ||
    normalized === "ounce" ||
    normalized === "ounces" ||
    normalized === "per_ounce" ||
    normalized === "$/oz" ||
    normalized === "usd/oz"
  ) {
    return "per_oz";
  }
  return "unit";
}

export const ReceiptPricingBasisSchema = z
  .preprocess(parsePricingBasis, z.enum(["unit", "per_lb", "per_oz"]))
  .catch("unit");

export type ReceiptPricingBasis = z.infer<typeof ReceiptPricingBasisSchema>;

export const PantryLocationSchema = z
  .enum(["pantry", "fridge", "freezer", "spice_rack", "other"])
  .catch("pantry");

export const DetectedPantryItemSchema = z.object({
  canonicalName: z.string().min(1),
  displayName: z.string().min(1),
  location: PantryLocationSchema,
  confidence: z.coerce.number().min(0).max(1).catch(0.85),
});

export const PantryScanResultSchema = z.object({
  items: z.array(DetectedPantryItemSchema).default([]),
  notes: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
});

export const ReceiptLineItemSchema = z.object({
  rawLabel: z.string().min(1),
  quantity: z.coerce.number().positive().catch(1),
  priceCents: z.preprocess(parseNonNegativeCents, z.number().int().min(0)),
  pricingBasis: ReceiptPricingBasisSchema.optional().default("unit"),
  unitPriceCents: z
    .preprocess(parseOptionalNonNegativeCents, z.number().int().min(0).nullable())
    .optional()
    .transform((v) => v ?? undefined),
  weight: z
    .preprocess(parseOptionalPositiveNumber, z.number().positive().nullable())
    .optional()
    .transform((v) => v ?? undefined),
  suggestedCanonicalName: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
});

export type ReceiptLineItem = z.infer<typeof ReceiptLineItemSchema>;

export const ReceiptScanResultSchema = z.object({
  storeName: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
  tripDate: z
    .string()
    .min(4)
    .catch(() => new Date().toISOString().slice(0, 10)),
  actualTotalCents: z.preprocess(parseNonNegativeCents, z.number().int().min(0)),
  lineItems: z.array(ReceiptLineItemSchema).default([]),
});

export const ExtractedIngredientSchema = z.object({
  rawText: z.string().min(1),
  canonicalName: z.string().min(1),
  quantity: z.preprocess(parseFlexibleQuantity, z.number().positive().nullable()),
  unit: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : null)),
  prepNote: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : null)),
  section: z
    .string()
    .nullable()
    .optional()
    .transform((v) => normalizeSectionName(v)),
});

export const ExtractedRecipeResultSchema = z.object({
  title: z.string().min(1),
  description: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v ?? ""),
  servings: z.coerce.number().int().positive().catch(4),
  prepTimeMinutes: z.preprocess(
    (v) => (v === null || v === undefined || v === "" ? null : Number(v)),
    z.number().int().nonnegative().nullable().catch(null)
  ),
  cookTimeMinutes: z.preprocess(
    (v) => (v === null || v === undefined || v === "" ? null : Number(v)),
    z.number().int().nonnegative().nullable().catch(null)
  ),
  ingredients: z.array(ExtractedIngredientSchema).min(1),
  instructions: z.array(z.string().min(1)).min(1),
  tags: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
});

export type PantryScanResult = z.infer<typeof PantryScanResultSchema>;
export type ReceiptScanResult = z.infer<typeof ReceiptScanResultSchema>;
export type ExtractedRecipeResult = z.infer<typeof ExtractedRecipeResultSchema>;

export interface AIProvider {
  readonly id: "gemini" | "mock";
  readonly displayName: string;
  scanPantryPhoto(images: ImageInput[]): Promise<PantryScanResult>;
  scanReceiptPhoto(
    images: ImageInput[],
    storeCatalogHints?: CatalogHint[]
  ): Promise<ReceiptScanResult>;
  extractRecipeFromPhotos(
    images: ImageInput[],
    canonicalHints?: string[]
  ): Promise<ExtractedRecipeResult>;
  parseRecipeFromText(
    rawText: string,
    sourceUrl?: string,
    canonicalHints?: string[]
  ): Promise<ExtractedRecipeResult>;
}
