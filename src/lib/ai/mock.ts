import { parseIngredientLine } from "@/lib/recipes/ingredient-parser";
import {
  detectIngredientSectionHeader,
  isLikelyIngredientLine,
  isLookaheadPlainSectionHeading,
  normalizeSectionName,
} from "@/lib/recipes/sections";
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
          section: "Salmon & Bowls",
        },
        {
          rawText: "1.5 cups jasmine rice",
          canonicalName: "jasmine rice",
          quantity: 1.5,
          unit: "cup",
          prepNote: "rinsed",
          section: "Salmon & Bowls",
        },
        {
          rawText: "1 lb broccoli crowns, cut into florets",
          canonicalName: "broccoli",
          quantity: 1,
          unit: "lb",
          prepNote: "cut into florets",
          section: "Salmon & Bowls",
        },
        {
          rawText: "3 tbsp soy sauce",
          canonicalName: "soy sauce",
          quantity: 3,
          unit: "tbsp",
          prepNote: null,
          section: "Honey Garlic Glaze",
        },
        {
          rawText: "3 tbsp honey",
          canonicalName: "honey",
          quantity: 3,
          unit: "tbsp",
          prepNote: null,
          section: "Honey Garlic Glaze",
        },
        {
          rawText: "3 cloves garlic, minced",
          canonicalName: "garlic",
          quantity: 3,
          unit: "clove",
          prepNote: "minced",
          section: "Honey Garlic Glaze",
        },
        {
          rawText: "1 tbsp toasted sesame seeds",
          canonicalName: "toasted sesame seeds",
          quantity: 1,
          unit: "tbsp",
          prepNote: "for garnish",
          section: "Garnish",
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
    const rawLines = rawText.split(/\r?\n/);
    const nonEmptyCount = rawLines.filter((l) => l.trim().length > 0).length;

    if (nonEmptyCount === 0) {
      return this.extractRecipeFromPhotos([]);
    }

    let title = "";
    let titleIdx = -1;
    for (let i = 0; i < rawLines.length; i++) {
      const trimmed = rawLines[i].trim();
      if (trimmed) {
        title = trimmed.replace(/^#+\s*/, "").slice(0, 80);
        titleIdx = i;
        break;
      }
    }
    if (!title) title = "Imported Social Recipe";

    const parsedIngredients: ExtractedRecipeResult["ingredients"] = [];
    const instructions: string[] = [];

    let mode: "unknown" | "ingredients" | "instructions" = "unknown";
    let currentIngredientSection: string | null = null;
    let prevBlankOrStart = true;

    for (let i = titleIdx + 1; i < rawLines.length; i++) {
      const line = rawLines[i].trim();
      if (!line) {
        prevBlankOrStart = true;
        continue;
      }

      const lower = line.toLowerCase();
      if (/^(ingredients|what you need)[:\s]*$/i.test(lower)) {
        mode = "ingredients";
        currentIngredientSection = null;
        prevBlankOrStart = true;
        continue;
      }
      if (/^(instructions|directions|steps|method)[:\s]*$/i.test(lower)) {
        mode = "instructions";
        prevBlankOrStart = false;
        continue;
      }

      if (mode !== "instructions") {
        const header = detectIngredientSectionHeader(line);
        if (header) {
          mode = "ingredients";
          currentIngredientSection = header;
          prevBlankOrStart = false;
          continue;
        }

        let nextNonEmpty: string | null = null;
        for (let j = i + 1; j < rawLines.length; j++) {
          const cand = rawLines[j].trim();
          if (cand) {
            nextNonEmpty = cand;
            break;
          }
        }

        if (
          mode === "ingredients" &&
          isLookaheadPlainSectionHeading(line, prevBlankOrStart, nextNonEmpty)
        ) {
          currentIngredientSection = normalizeSectionName(line);
          prevBlankOrStart = false;
          continue;
        }
      }

      const isNumberedStep = /^\d+[.)]\s+/.test(line);
      const cleaned = line
        .replace(/^(?:[-•]|\*(?!\*))\s*/, "")
        .replace(/^\d+[.)]\s+/, "")
        .trim();

      if (mode === "instructions" || isNumberedStep) {
        if (cleaned) instructions.push(cleaned);
        prevBlankOrStart = false;
        continue;
      }

      if (mode === "ingredients" || isLikelyIngredientLine(line)) {
        const parsed = parseIngredientLine(cleaned);
        parsedIngredients.push({
          rawText: cleaned,
          canonicalName: parsed.canonicalName,
          quantity: parsed.quantity,
          unit: parsed.unit,
          prepNote: parsed.prepNote,
          section: currentIngredientSection,
        });
      } else if (cleaned.length > 15) {
        instructions.push(cleaned);
      }

      prevBlankOrStart = false;
    }

    if (parsedIngredients.length === 0) {
      parsedIngredients.push(
        {
          rawText: "1 lb chicken breast",
          canonicalName: "chicken breast",
          quantity: 1,
          unit: "lb",
          prepNote: null,
          section: null,
        },
        {
          rawText: "2 tbsp olive oil",
          canonicalName: "olive oil",
          quantity: 2,
          unit: "tbsp",
          prepNote: null,
          section: null,
        },
        {
          rawText: "2 cloves garlic, minced",
          canonicalName: "garlic",
          quantity: 2,
          unit: "clove",
          prepNote: "minced",
          section: null,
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
