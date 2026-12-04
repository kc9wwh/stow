import { parseIngredientLine, type ParsedIngredient } from "./ingredient-parser";

const META_HEADINGS = new Set([
  "ingredients",
  "what you need",
  "instructions",
  "directions",
  "steps",
  "method",
  "preparation",
  "notes",
  "tips",
  "nutrition",
  "equipment",
  "servings",
  "yield",
  "prep time",
  "cook time",
  "total time",
]);

const MEASUREMENT_UNIT_REGEX =
  /\b(cup|cups|tbsp|tbsps|tablespoon|tablespoons|tsp|tsps|teaspoon|teaspoons|fl\.?\s*oz|oz|ounce|ounces|lb|lbs|pound|pounds|g|gram|grams|kg|kilogram|kilograms|ml|l|liter|liters|clove|cloves|can|cans|jar|jars|pinch|dash|bunch|bunches|package|packages|pack|packs|slice|slices|stalk|stalks|sprig|sprigs|head|stick|sticks|fillet|fillets)\b/i;

const NUMBER_AND_UNIT_REGEX =
  /\b\d+(?:\.\d+)?\s*(?:cup|cups|tbsp|tbsps|tablespoon|tablespoons|tsp|tsps|teaspoon|teaspoons|fl\.?\s*oz|oz|ounce|ounces|lb|lbs|pound|pounds|g|gram|grams|kg|kilogram|kilograms|ml|l|liter|liters|clove|cloves|can|cans|jar|jars|pinch|dash|bunch|bunches|package|packages|pack|packs|slice|slices|stalk|stalks|sprig|sprigs|head|stick|sticks|fillet|fillets)\b/i;

const COMMON_UNQUANTIFIED_INGREDIENTS = new Set([
  "salt",
  "pepper",
  "salt and pepper",
  "salt & pepper",
  "kosher salt",
  "sea salt",
  "black pepper",
  "olive oil",
  "vegetable oil",
  "canola oil",
  "cooking spray",
  "water",
  "ice",
  "butter",
  "sugar",
  "flour",
  "garlic",
  "onion",
  "pickles",
  "lettuce",
  "tomato",
  "cilantro",
  "parsley",
  "green onions",
  "scallions",
  "sesame seeds",
]);

const LEADING_QUANTITY_REGEX = /^(?:\d|[½⅓⅔¼¾⅛⅜⅝⅞])/;
const BULLET_PREFIX_REGEX = /^(?:[-•]|\*(?!\*))\s+/;

export function normalizeSectionName(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  let cur = value.trim();
  let prev = "";

  while (cur && cur !== prev) {
    prev = cur;
    cur = cur.replace(/^#+\s*/, "").trim();

    if (
      (cur.startsWith("**") && cur.endsWith("**") && cur.length > 4) ||
      (cur.startsWith("__") && cur.endsWith("__") && cur.length > 4)
    ) {
      cur = cur.slice(2, -2).trim();
    } else if (
      (cur.startsWith("*") && cur.endsWith("*") && cur.length > 2) ||
      (cur.startsWith("_") && cur.endsWith("_") && cur.length > 2)
    ) {
      cur = cur.slice(1, -1).trim();
    } else if (
      (cur.startsWith("[") && cur.endsWith("]") && cur.length > 2) ||
      (cur.startsWith("【") && cur.endsWith("】") && cur.length > 2)
    ) {
      cur = cur.slice(1, -1).trim();
    }

    cur = cur.replace(/^[-–—=•*]+\s*/, "");
    cur = cur.replace(/\s*[-–—=]+$/, "");
    cur = cur.replace(/:+$/, "").trim();
  }

  cur = cur.replace(/\s+/g, " ").trim();
  if (!cur) return null;
  return cur.slice(0, 100);
}

function isMetaHeading(normalized: string): boolean {
  return META_HEADINGS.has(normalized.toLowerCase());
}

function containsQuantityOrUnit(line: string): boolean {
  const withoutBullet = line.replace(BULLET_PREFIX_REGEX, "").trim();
  if (LEADING_QUANTITY_REGEX.test(withoutBullet)) return true;
  if (NUMBER_AND_UNIT_REGEX.test(withoutBullet)) return true;
  return false;
}

export function detectIngredientSectionHeader(rawLine: string): string | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;

  // 1. Markdown heading: ## For the Sauce
  const mdMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
  if (mdMatch) {
    if (containsQuantityOrUnit(mdMatch[1])) return null;
    const norm = normalizeSectionName(mdMatch[1]);
    return norm && !isMetaHeading(norm) ? norm : null;
  }

  // 2. Bracketed heading: [Spicy Mayo] or 【Spicy Mayo】
  const bracketMatch = trimmed.match(/^(?:\[([^\]]+)\]|【([^】]+)】)$/);
  if (bracketMatch) {
    const inner = bracketMatch[1] ?? bracketMatch[2] ?? "";
    if (containsQuantityOrUnit(inner)) return null;
    const norm = normalizeSectionName(inner);
    return norm && !isMetaHeading(norm) ? norm : null;
  }

  // 3. Decorative divider heading: --- Sauce ---
  const dividerMatch = trimmed.match(/^[-–—=]{2,}\s*(.+?)\s*[-–—=]{2,}$/);
  if (dividerMatch) {
    if (containsQuantityOrUnit(dividerMatch[1])) return null;
    const norm = normalizeSectionName(dividerMatch[1]);
    return norm && !isMetaHeading(norm) ? norm : null;
  }

  // 4. Wrapping bold heading: **Spicy Mayo** or __Spicy Mayo:__
  const boldMatch = trimmed.match(/^(?:\*\*([^*]+)\*\*|__([^_]+)__):?$/);
  if (boldMatch) {
    const inner = boldMatch[1] ?? boldMatch[2] ?? "";
    if (containsQuantityOrUnit(inner)) return null;
    const norm = normalizeSectionName(inner);
    return norm && !isMetaHeading(norm) ? norm : null;
  }

  // Reject lines starting with quantities or containing numbered measurement units
  if (containsQuantityOrUnit(trimmed)) return null;

  // 5. Colon-terminated header: "For the Sauce:", "Spicy Mayo:", "Assembly:"
  if (trimmed.endsWith(":")) {
    const norm = normalizeSectionName(trimmed);
    if (!norm || isMetaHeading(norm)) return null;
    const wordCount = norm.split(/\s+/).filter(Boolean).length;
    if (norm.length >= 2 && norm.length <= 60 && wordCount <= 8) {
      return norm;
    }
    return null;
  }

  // 6. Explicit "For ..." heading without a colon: "For the chicken", "For serving"
  if (/^for\s+(?:the\s+)?[a-z][a-z0-9\s&/'-]{1,45}$/i.test(trimmed)) {
    if (trimmed.includes(",") || MEASUREMENT_UNIT_REGEX.test(trimmed)) {
      return null;
    }
    const norm = normalizeSectionName(trimmed);
    if (!norm || isMetaHeading(norm)) return null;
    const wordCount = norm.split(/\s+/).filter(Boolean).length;
    if (wordCount <= 7) {
      return norm;
    }
  }

  return null;
}

export function isLikelyIngredientLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (BULLET_PREFIX_REGEX.test(trimmed)) return true;
  const cleaned = trimmed.replace(BULLET_PREFIX_REGEX, "").trim();
  if (LEADING_QUANTITY_REGEX.test(cleaned)) return true;
  if (MEASUREMENT_UNIT_REGEX.test(cleaned)) return true;
  return false;
}

export function isLookaheadPlainSectionHeading(
  line: string,
  prevBlankOrStart: boolean,
  nextNonEmptyLine: string | null
): boolean {
  if (!prevBlankOrStart || !nextNonEmptyLine) return false;
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (BULLET_PREFIX_REGEX.test(trimmed)) return false;
  if (isLikelyIngredientLine(trimmed)) return false;
  if (trimmed.includes(",") || /\.$/.test(trimmed)) return false;

  const norm = normalizeSectionName(trimmed);
  if (!norm || isMetaHeading(norm)) return false;

  const words = norm.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 4 || norm.length > 35) return false;

  const lower = norm.toLowerCase();
  if (COMMON_UNQUANTIFIED_INGREDIENTS.has(lower)) return false;
  if (/\b(?:to taste|for frying|for garnish|for serving)$/i.test(lower)) {
    return false;
  }

  return isLikelyIngredientLine(nextNonEmptyLine);
}

export interface ParsedSectionedIngredient extends ParsedIngredient {
  section: string | null;
}

export function parseIngredientsWithSections(rawText: string): ParsedSectionedIngredient[] {
  const lines = rawText.split(/\r?\n/);
  const result: ParsedSectionedIngredient[] = [];

  let currentSection: string | null = null;
  let prevBlankOrStart = true;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      prevBlankOrStart = true;
      continue;
    }

    const explicitHeader = detectIngredientSectionHeader(trimmed);
    if (explicitHeader) {
      currentSection = explicitHeader;
      prevBlankOrStart = false;
      continue;
    }

    // Look ahead for the next non-empty line
    let nextNonEmpty: string | null = null;
    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j].trim();
      if (candidate) {
        nextNonEmpty = candidate;
        break;
      }
    }

    if (isLookaheadPlainSectionHeading(trimmed, prevBlankOrStart, nextNonEmpty)) {
      currentSection = normalizeSectionName(trimmed);
      prevBlankOrStart = false;
      continue;
    }

    const normLine = normalizeSectionName(trimmed);
    if (normLine && isMetaHeading(normLine) && trimmed.endsWith(":")) {
      prevBlankOrStart = false;
      continue;
    }

    const cleaned = trimmed
      .replace(BULLET_PREFIX_REGEX, "")
      .replace(/^\d+[.)]\s+/, "")
      .trim();

    if (cleaned) {
      const parsed = parseIngredientLine(cleaned);
      result.push({
        ...parsed,
        section: currentSection,
      });
    }

    prevBlankOrStart = false;
  }

  return result;
}

export function splitExistingHeaderRowsIntoSections<
  T extends { rawText: string; section?: string | null },
>(items: T[]): { items: T[]; detectedHeaders: number } {
  const out: T[] = [];
  let currentSection: string | null = null;
  let detectedHeaders = 0;

  for (const item of items) {
    const header = detectIngredientSectionHeader(item.rawText);
    if (header) {
      currentSection = header;
      detectedHeaders++;
      continue;
    }
    const existingSection = normalizeSectionName(item.section);
    out.push({
      ...item,
      section: currentSection ?? existingSection,
    });
  }

  return { items: out, detectedHeaders };
}

export interface IngredientSectionGroup<T> {
  key: string;
  section: string | null;
  items: Array<{ item: T; index: number }>;
}

export function groupIngredientsBySection<T extends { section?: string | null }>(
  ingredients: T[]
): IngredientSectionGroup<T>[] {
  const groups: IngredientSectionGroup<T>[] = [];
  const byKey = new Map<string, IngredientSectionGroup<T>>();

  ingredients.forEach((item, index) => {
    const normalized = normalizeSectionName(item.section);
    const key = normalized ? normalized.toLowerCase() : "";
    let group = byKey.get(key);
    if (!group) {
      group = {
        key,
        section: normalized,
        items: [],
      };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push({ item, index });
  });

  return groups;
}

export function extractSectionNames(
  ingredients: Array<{ section?: string | null }>
): string[] {
  return groupIngredientsBySection(ingredients)
    .map((g) => g.section)
    .filter((s): s is string => s !== null);
}

export function orderIngredientsBySection<T extends { section?: string | null }>(
  ingredients: T[]
): T[] {
  return groupIngredientsBySection(ingredients).flatMap((g) =>
    g.items.map(({ item }) => ({
      ...item,
      section: g.section,
    }))
  );
}
