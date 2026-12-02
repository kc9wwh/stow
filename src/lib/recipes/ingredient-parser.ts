import { normalizeUnit } from "@/lib/pricing/units";

const UNICODE_FRACTIONS: Record<string, string> = {
  "½": "1/2",
  "⅓": "1/3",
  "⅔": "2/3",
  "¼": "1/4",
  "¾": "3/4",
  "⅛": "1/8",
  "⅜": "3/8",
  "⅝": "5/8",
  "⅞": "7/8",
};

const KNOWN_UNITS = new Set([
  "tsp",
  "tsps",
  "teaspoon",
  "teaspoons",
  "tbsp",
  "tbsps",
  "tablespoon",
  "tablespoons",
  "fl",
  "fl_oz",
  "cup",
  "cups",
  "c",
  "pint",
  "pints",
  "pt",
  "quart",
  "quarts",
  "qt",
  "gallon",
  "gallons",
  "gal",
  "ml",
  "l",
  "liter",
  "liters",
  "oz",
  "ounce",
  "ounces",
  "lb",
  "lbs",
  "pound",
  "pounds",
  "g",
  "gram",
  "grams",
  "kg",
  "kilogram",
  "kilograms",
  "clove",
  "cloves",
  "bunch",
  "bunches",
  "can",
  "cans",
  "jar",
  "jars",
  "pack",
  "packs",
  "package",
  "packages",
  "loaf",
  "loaves",
  "bottle",
  "bottles",
  "bag",
  "bags",
  "box",
  "boxes",
  "stick",
  "sticks",
  "each",
]);

function parseLeadingNumber(token: string): number | null {
  if (/^\d+\/\d+$/.test(token)) {
    const [num, den] = token.split("/").map(Number);
    return den !== 0 ? num / den : null;
  }
  if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(token)) {
    return Number(token);
  }
  return null;
}

export interface ParsedIngredient {
  rawText: string;
  quantity: number | null;
  unit: string | null;
  canonicalName: string;
  prepNote: string | null;
}

export function parseIngredientLine(rawLine: string): ParsedIngredient {
  let line = rawLine.trim();
  for (const [uni, ascii] of Object.entries(UNICODE_FRACTIONS)) {
    line = line.replaceAll(uni, ` ${ascii} `);
  }
  line = line.replace(/^\/\s*(?:\d+(?:\.\d+)?\s*(?:g|kg|ml|l|oz|lb)\b\s*)?/i, "");
  line = line.replace(/\s+/g, " ").trim();

  // Extract prep note after first comma
  let prepNote: string | null = null;
  const commaIdx = line.indexOf(",");
  let mainPart = line;
  if (commaIdx > 0) {
    mainPart = line.slice(0, commaIdx).trim();
    prepNote = line.slice(commaIdx + 1).trim() || null;
  }

  // Handle parenthetical package size like "1 (15 oz) can black beans"
  mainPart = mainPart.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();

  const tokens = mainPart.split(" ");
  let idx = 0;
  let quantity: number | null = null;

  // Handle ranges like "2-3" -> take midpoint/upper or first
  if (tokens[idx] && /^\d+(?:\.\d+)?-\d+(?:\.\d+)?$/.test(tokens[idx])) {
    const [a, b] = tokens[idx].split("-").map(Number);
    quantity = (a + b) / 2;
    idx++;
  } else {
    const first = tokens[idx] ? parseLeadingNumber(tokens[idx]) : null;
    if (first !== null) {
      quantity = first;
      idx++;
      const second = tokens[idx] ? parseLeadingNumber(tokens[idx]) : null;
      if (second !== null && tokens[idx].includes("/")) {
        quantity += second;
        idx++;
      }
    }
  }

  let unit: string | null = null;
  if (tokens[idx]) {
    const candidate = tokens[idx].toLowerCase().replace(/\.$/, "");
    if (candidate === "fl" && tokens[idx + 1]?.toLowerCase().startsWith("oz")) {
      unit = "fl_oz";
      idx += 2;
    } else if (KNOWN_UNITS.has(candidate)) {
      unit = normalizeUnit(candidate);
      idx++;
    } else if (quantity !== null) {
      unit = "each";
    }
  }

  if (tokens[idx]?.toLowerCase() === "of") {
    idx++;
  }

  const remainder = tokens
    .slice(idx)
    .join(" ")
    .replace(/^(?:a\s+)?(?:pinch|dash|splash|handful|squeeze|sprinkle)\s+of\s+/i, "")
    .replace(/\b(freshly|finely|roughly|thinly)\s+(chopped|diced|minced|sliced|grated)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  return {
    rawText: rawLine.trim(),
    quantity,
    unit,
    canonicalName: remainder || rawLine.trim().toLowerCase(),
    prepNote,
  };
}
