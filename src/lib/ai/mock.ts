import { parseIngredientLine } from "@/lib/recipes/ingredient-parser";
import type {
  AIProvider,
  CatalogHint,
  ExtractedRecipeResult,
  ImageInput,
  PantryScanResult,
  ReceiptScanResult,
} from "./types";

export class MockAIProvider implements AIProvider {
  readonly id = "mock" as const;
  readonly displayName = "Mock AI Mode (Deterministic Dev Fallback)";

  async scanPantryPhoto(_images: ImageInput[]): Promise<PantryScanResult> {
    return {
      items: [
        {
          canonicalName: "smoked paprika",
          displayName: "Smoked Paprika",
          location: "spice_rack",
          confidence: 0.96,
        },
        {
          canonicalName: "ground cumin",
          displayName: "Ground Cumin",
          location: "spice_rack",
          confidence: 0.94,
        },
        {
          canonicalName: "garlic powder",
          displayName: "Garlic Powder",
          location: "spice_rack",
          confidence: 0.95,
        },
        {
          canonicalName: "dried oregano",
          displayName: "Dried Oregano",
          location: "spice_rack",
          confidence: 0.91,
        },
        {
          canonicalName: "soy sauce",
          displayName: "Soy Sauce",
          location: "pantry",
          confidence: 0.93,
        },
        {
          canonicalName: "olive oil",
          displayName: "Extra Virgin Olive Oil",
          location: "pantry",
          confidence: 0.92,
        },
      ],
      notes: "Sample Woodman's pantry & spice rack recognition (Mock AI).",
    };
  }

  async scanReceiptPhoto(
    _images: ImageInput[],
    _storeCatalogHints?: CatalogHint[]
  ): Promise<ReceiptScanResult> {
    const today = new Date().toISOString().slice(0, 10);
    return {
      storeName: "Woodman's Food Market - Altoona",
      tripDate: today,
      actualTotalCents: 1896,
      lineItems: [
        {
          rawLabel: "KMPS HVY WHP 16Z",
          quantity: 1,
          priceCents: 369,
          pricingBasis: "unit",
          unitPriceCents: 369,
          suggestedCanonicalName: "heavy cream",
        },
        {
          rawLabel: "BADIA SMK PAPRIKA",
          quantity: 1,
          priceCents: 319,
          pricingBasis: "unit",
          unitPriceCents: 319,
          suggestedCanonicalName: "smoked paprika",
        },
        {
          rawLabel: "ONION YELLOW 3LB",
          quantity: 1,
          priceCents: 249,
          pricingBasis: "unit",
          unitPriceCents: 249,
          suggestedCanonicalName: "yellow onion",
        },
        {
          rawLabel: "CHKN BRST BNLS LB",
          quantity: 1,
          priceCents: 770,
          pricingBasis: "per_lb",
          unitPriceCents: 329,
          weight: 2.34,
          suggestedCanonicalName: "chicken breast",
        },
        {
          rawLabel: "BARILLA RIGATONI 16Z",
          quantity: 1,
          priceCents: 189,
          pricingBasis: "unit",
          unitPriceCents: 189,
          suggestedCanonicalName: "rigatoni",
        },
      ],
    };
  }

  async extractRecipeFromPhotos(
    _images: ImageInput[],
    _canonicalHints?: string[]
  ): Promise<ExtractedRecipeResult> {
    return {
      title: "Honey Garlic Glazed Salmon Bowls",
      description:
        "Meal-kit style roasted salmon glazed in sweet honey garlic soy sauce over fluffy jasmine rice and charred broccoli.",
      servings: 4,
      prepTimeMinutes: 15,
      cookTimeMinutes: 20,
      tags: ["meal-kit", "seafood", "bowls"],
      ingredients: [
        {
          rawText: "1 lb salmon fillets",
          canonicalName: "salmon fillets",
          quantity: 1,
          unit: "lb",
          prepNote: "patted dry",
        },
        {
          rawText: "1.5 cups jasmine rice",
          canonicalName: "jasmine rice",
          quantity: 1.5,
          unit: "cup",
          prepNote: "rinsed",
        },
        {
          rawText: "1 lb broccoli crowns, cut into florets",
          canonicalName: "broccoli",
          quantity: 1,
          unit: "lb",
          prepNote: "cut into florets",
        },
        {
          rawText: "3 tbsp soy sauce",
          canonicalName: "soy sauce",
          quantity: 3,
          unit: "tbsp",
          prepNote: null,
        },
        {
          rawText: "3 tbsp honey",
          canonicalName: "honey",
          quantity: 3,
          unit: "tbsp",
          prepNote: null,
        },
        {
          rawText: "3 cloves garlic, minced",
          canonicalName: "garlic",
          quantity: 3,
          unit: "clove",
          prepNote: "minced",
        },
        {
          rawText: "1 tbsp toasted sesame seeds",
          canonicalName: "toasted sesame seeds",
          quantity: 1,
          unit: "tbsp",
          prepNote: "for garnish",
        },
      ],
      instructions: [
        "Cook rinsed jasmine rice according to package directions and fluff with a fork.",
        "Toss broccoli florets with olive oil, salt, and pepper; roast at 425°F for 18 minutes.",
        "Whisk soy sauce, honey, and minced garlic in a small bowl.",
        "Sear salmon fillets 4 minutes per side, brush with honey garlic glaze during the last 2 minutes.",
        "Assemble rice, roasted broccoli, and glazed salmon in bowls; finish with toasted sesame seeds.",
      ],
    };
  }

  async parseRecipeFromText(
    rawText: string,
    _sourceUrl?: string,
    _canonicalHints?: string[]
  ): Promise<ExtractedRecipeResult> {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      return this.extractRecipeFromPhotos([]);
    }

    const title = lines[0].replace(/^#+\s*/, "").slice(0, 80) || "Imported Social Recipe";
    const parsedIngredients: ExtractedRecipeResult["ingredients"] = [];
    const instructions: string[] = [];

    let section: "unknown" | "ingredients" | "instructions" = "unknown";

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      const lower = line.toLowerCase();
      if (/^(ingredients|what you need)[:\s]*$/i.test(lower)) {
        section = "ingredients";
        continue;
      }
      if (/^(instructions|directions|steps|method)[:\s]*$/i.test(lower)) {
        section = "instructions";
        continue;
      }

      const cleaned = line.replace(/^[-•*]\s*/, "").replace(/^\d+[.)]\s*/, "");

      if (section === "instructions" || /^\d+[.)]\s+/.test(line)) {
        instructions.push(cleaned);
        continue;
      }

      if (
        section === "ingredients" ||
        /^(\d+|½|¼|¾|⅓|⅔)/.test(cleaned) ||
        /\b(cup|cups|tbsp|tsp|oz|lb|cloves?|can|cans|jar|pinch)\b/i.test(cleaned)
      ) {
        const parsed = parseIngredientLine(cleaned);
        parsedIngredients.push({
          rawText: cleaned,
          canonicalName: parsed.canonicalName,
          quantity: parsed.quantity,
          unit: parsed.unit,
          prepNote: parsed.prepNote,
        });
      } else if (cleaned.length > 15) {
        instructions.push(cleaned);
      }
    }

    if (parsedIngredients.length === 0) {
      parsedIngredients.push(
        {
          rawText: "1 lb chicken breast",
          canonicalName: "chicken breast",
          quantity: 1,
          unit: "lb",
          prepNote: null,
        },
        {
          rawText: "2 tbsp olive oil",
          canonicalName: "olive oil",
          quantity: 2,
          unit: "tbsp",
          prepNote: null,
        },
        {
          rawText: "2 cloves garlic, minced",
          canonicalName: "garlic",
          quantity: 2,
          unit: "clove",
          prepNote: "minced",
        }
      );
    }

    if (instructions.length === 0) {
      instructions.push("Prepare ingredients, cook over medium heat until done, and serve warm.");
    }

    return {
      title,
      description: "Parsed from pasted text (Mock AI).",
      servings: 4,
      prepTimeMinutes: 10,
      cookTimeMinutes: 20,
      tags: ["imported"],
      ingredients: parsedIngredients,
      instructions,
    };
  }
}
