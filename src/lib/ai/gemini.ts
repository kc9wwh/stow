import { GoogleGenAI } from "@google/genai";
import {
  ExtractedRecipeResultSchema,
  PantryScanResultSchema,
  ReceiptScanResultSchema,
  type AIProvider,
  type CatalogHint,
  type ExtractedRecipeResult,
  type ImageInput,
  type PantryScanResult,
  type ReceiptScanResult,
} from "./types";

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate);
}

export class GeminiAIProvider implements AIProvider {
  readonly id = "gemini" as const;
  readonly displayName: string;
  private readonly client: GoogleGenAI;
  private readonly model: string;

  constructor(apiKey: string, model = "gemini-2.5-flash") {
    this.client = new GoogleGenAI({ apiKey });
    this.model = model;
    this.displayName = `Google Gemini (${model})`;
  }

  private async generateJson(prompt: string, images: ImageInput[] = []): Promise<unknown> {
    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [{ text: prompt }];

    for (const img of images) {
      const cleanBase64 = img.base64.includes(",") ? img.base64.split(",")[1] : img.base64;
      parts.push({
        inlineData: {
          mimeType: img.mimeType || "image/jpeg",
          data: cleanBase64,
        },
      });
    }

    const response = await this.client.models.generateContent({
      model: this.model,
      contents: [{ role: "user", parts }],
      config: {
        responseMimeType: "application/json",
      },
    });

    const text = response.text;
    if (!text) {
      throw new Error("Gemini returned an empty response");
    }
    return extractJsonObject(text);
  }

  async scanPantryPhoto(images: ImageInput[]): Promise<PantryScanResult> {
    const prompt = `Inspect the pantry, fridge, or spice rack image(s) and list all clearly identifiable cooking staples, spices, condiments, and ingredients.
Return ONLY valid JSON matching:
{
  "items": [
    {
      "canonicalName": "lowercase generic ingredient name, e.g. smoked paprika",
      "displayName": "Readable name, e.g. Smoked Paprika",
      "location": "spice_rack | pantry | fridge | freezer | other",
      "confidence": 0.0 to 1.0
    }
  ],
  "notes": "optional brief observation"
}`;
    const raw = await this.generateJson(prompt, images);
    return PantryScanResultSchema.parse(raw);
  }

  async scanReceiptPhoto(
    images: ImageInput[],
    storeCatalogHints: CatalogHint[] = []
  ): Promise<ReceiptScanResult> {
    const hintsSnippet = storeCatalogHints
      .slice(0, 80)
      .map((h) => `${h.canonicalName} (${h.productName})`)
      .join("; ");

    const prompt = `Extract grocery receipt details from the image(s).
Convert all prices to integer USD cents (e.g. $3.49 -> 349). Ignore tax/subtotal summary lines inside lineItems.
Always put the total line amount paid in "priceCents".
Pricing rules per line item:
- Use "pricingBasis": "per_lb" ONLY for variable-weight items sold/weighed by the pound (e.g. "2.34 lb @ $3.29/lb = $7.70"): set "weight": 2.34, "unitPriceCents": 329, "priceCents": 770, "quantity": 1.
- Use "pricingBasis": "per_oz" ONLY for variable-weight items sold/weighed by the ounce: set "weight" to numeric ounces, "unitPriceCents" to cents per oz, "priceCents" to total line cents, "quantity": 1.
- Use "pricingBasis": "unit" for standard packaged items AND fixed-weight bagged goods sold at a flat price (e.g. "ONION YELLOW 3LB $2.49" MUST use "pricingBasis": "unit" with "weight": null — do NOT mark fixed-weight bags as "per_lb").
- For multi-quantity unit lines (e.g. "2 @ $1.89 = $3.78"), use "pricingBasis": "unit", "quantity": 2, "unitPriceCents": 189, "priceCents": 378, "weight": null.
Catalog hints: ${hintsSnippet || "standard US grocery items"}
Return ONLY valid JSON matching:
{
  "storeName": "store name if visible",
  "tripDate": "YYYY-MM-DD",
  "actualTotalCents": 1896,
  "lineItems": [
    {
      "rawLabel": "KMPS HVY WHP 16Z",
      "quantity": 1,
      "priceCents": 369,
      "pricingBasis": "unit",
      "unitPriceCents": 369,
      "weight": null,
      "suggestedCanonicalName": "heavy cream"
    },
    {
      "rawLabel": "CHKN BRST BNLS LB",
      "quantity": 1,
      "priceCents": 770,
      "pricingBasis": "per_lb",
      "unitPriceCents": 329,
      "weight": 2.34,
      "suggestedCanonicalName": "chicken breast"
    }
  ]
}`;
    const raw = await this.generateJson(prompt, images);
    return ReceiptScanResultSchema.parse(raw);
  }

  async extractRecipeFromPhotos(
    images: ImageInput[],
    canonicalHints: string[] = []
  ): Promise<ExtractedRecipeResult> {
    const hintsLine =
      canonicalHints.length > 0
        ? `\nWhen an ingredient matches one of these active store canonical names, use that EXACT canonicalName (do not use "or" or "/" alternatives in canonicalName): ${canonicalHints.slice(0, 160).join(", ")}.`
        : "";

    const prompt = `Extract a complete structured recipe from the provided photo(s) (which may be a handwritten card or front/back of a meal-kit card).
Normalize ingredient units when possible to: tsp, tbsp, fl_oz, cup, pint, quart, gallon, ml, l, oz, lb, g, kg, each, clove, bunch, can, jar, pack, loaf, bottle, bag, box, stick.
Use a single clean lowercase generic name for canonicalName (e.g. "unsalted butter" instead of "butter or margarine").
If ingredients are grouped under component or section headings (e.g., "For the Chicken", "Spicy Mayo", "Sauce", "Marinade", "Assembly"), preserve that exact heading in each ingredient's "section" field (or null if ungrouped). Do NOT output section headers as standalone ingredient rows, and do NOT merge/deduplicate ingredients that intentionally appear in multiple components (keep each component's ingredient row under its own "section").${hintsLine}
Return ONLY valid JSON matching:
{
  "title": "Recipe Title",
  "description": "1-2 sentence summary",
  "servings": 4,
  "prepTimeMinutes": 15,
  "cookTimeMinutes": 25,
  "tags": ["weeknight"],
  "ingredients": [
    {
      "rawText": "1 cup heavy cream",
      "canonicalName": "heavy cream",
      "quantity": 1,
      "unit": "cup",
      "prepNote": null,
      "section": null
    }
  ],
  "instructions": ["Step 1...", "Step 2..."]
}`;
    const raw = await this.generateJson(prompt, images);
    return ExtractedRecipeResultSchema.parse(raw);
  }

  async parseRecipeFromText(
    rawText: string,
    sourceUrl?: string,
    canonicalHints: string[] = []
  ): Promise<ExtractedRecipeResult> {
    const hintsLine =
      canonicalHints.length > 0
        ? `\nWhen an ingredient matches one of these active store canonical names, use that EXACT canonicalName (do not use "or" or "/" alternatives in canonicalName): ${canonicalHints.slice(0, 160).join(", ")}.`
        : "";

    const prompt = `Parse the following recipe text${sourceUrl ? ` (from ${sourceUrl})` : ""} into structured recipe JSON.
Normalize ingredient units when possible to: tsp, tbsp, fl_oz, cup, pint, quart, gallon, ml, l, oz, lb, g, kg, each, clove, bunch, can, jar, pack, loaf, bottle, bag, box, stick.
Use a single clean lowercase generic name for canonicalName.
If ingredients are grouped under component or section headings (e.g., "For the Chicken", "Spicy Mayo", "Sauce", "Marinade", "Assembly"), preserve that exact heading in each ingredient's "section" field (or null if ungrouped). Do NOT output section headers as standalone ingredient rows, and do NOT merge/deduplicate ingredients that intentionally appear in multiple components (keep each component's ingredient row under its own "section").${hintsLine}
Return ONLY valid JSON matching:
{
  "title": "Recipe Title",
  "description": "1-2 sentence summary",
  "servings": 4,
  "prepTimeMinutes": 15,
  "cookTimeMinutes": 25,
  "tags": ["imported"],
  "ingredients": [
    {
      "rawText": "1 cup heavy cream",
      "canonicalName": "heavy cream",
      "quantity": 1,
      "unit": "cup",
      "prepNote": null,
      "section": null
    }
  ],
  "instructions": ["Step 1...", "Step 2..."]
}

TEXT:
${rawText.slice(0, 12000)}`;
    const raw = await this.generateJson(prompt);
    return ExtractedRecipeResultSchema.parse(raw);
  }
}
