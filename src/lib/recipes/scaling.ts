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

const CULINARY_FRACTIONS: Array<{ value: number; label: string }> = [
  { value: 1 / 8, label: "1/8" },
  { value: 1 / 4, label: "1/4" },
  { value: 1 / 3, label: "1/3" },
  { value: 3 / 8, label: "3/8" },
  { value: 1 / 2, label: "1/2" },
  { value: 5 / 8, label: "5/8" },
  { value: 2 / 3, label: "2/3" },
  { value: 3 / 4, label: "3/4" },
  { value: 7 / 8, label: "7/8" },
];

const FRACTION_TOLERANCE = 0.015;

const SINGULAR_TO_PLURAL_UNIT: Record<string, string> = {
  cup: "cups",
  clove: "cloves",
  can: "cans",
  jar: "jars",
  bunch: "bunches",
  package: "packages",
  pack: "packs",
  loaf: "loaves",
  bottle: "bottles",
  bag: "bags",
  box: "boxes",
  stick: "sticks",
  teaspoon: "teaspoons",
  tablespoon: "tablespoons",
  ounce: "ounces",
  pound: "pounds",
  gram: "grams",
  kilogram: "kilograms",
  liter: "liters",
  pint: "pints",
  quart: "quarts",
  gallon: "gallons",
  slice: "slices",
  stalk: "stalks",
  sprig: "sprigs",
  head: "heads",
  fillet: "fillets",
  pinch: "pinches",
  dash: "dashes",
};

const PLURAL_TO_SINGULAR_UNIT: Record<string, string> = Object.fromEntries(
  Object.entries(SINGULAR_TO_PLURAL_UNIT).map(([sing, plur]) => [plur, sing])
);

const QTY_TOKEN_SOURCE = String.raw`(?:\d+\s+\d+\/\d+|\d+\s*[½⅓⅔¼¾⅛⅜⅝⅞]|\d+\/\d+|[½⅓⅔¼¾⅛⅜⅝⅞]|\d+(?:\.\d+)?|\.\d+)`;

const ATTACHED_UNIT_REGEX = /^([a-zA-Z]+)(.*)$/;
const KNOWN_ATTACHED_UNITS = new Set([
  "g",
  "kg",
  "ml",
  "l",
  "oz",
  "lb",
  "lbs",
  "tsp",
  "tbsp",
  "c",
]);

const LEADING_RANGE_REGEX = new RegExp(
  `^(${QTY_TOKEN_SOURCE})\\s*(?:(-|–)|\\s+(to)\\s+)\\s*(${QTY_TOKEN_SOURCE})(?=\\s|$)(.*)$`,
  "i"
);

const LEADING_SINGLE_REGEX = new RegExp(`^(${QTY_TOKEN_SOURCE})(.*)$`);

function parseQuantityToken(token: string): number | null {
  let normalized = token.trim();
  for (const [uni, ascii] of Object.entries(UNICODE_FRACTIONS)) {
    normalized = normalized.replaceAll(uni, ` ${ascii} `);
  }
  normalized = normalized.replace(/\s+/g, " ").trim();
  if (!normalized) return null;

  const parts = normalized.split(" ");
  let total = 0;
  for (const part of parts) {
    if (/^\d+\/\d+$/.test(part)) {
      const [num, den] = part.split("/").map(Number);
      if (den === 0) return null;
      total += num / den;
    } else if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(part)) {
      total += Number(part);
    } else {
      return null;
    }
  }
  return Number.isFinite(total) ? total : null;
}

/**
 * Format a positive quantity into a readable culinary fraction (`1/2`, `1 1/2`, `1/3`)
 * when close to a common fraction, or a clean decimal otherwise.
 */
export function formatScaledQuantity(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return "0";
  }

  const whole = Math.floor(value);
  const frac = value - whole;

  if (frac < FRACTION_TOLERANCE) {
    if (whole === 0) {
      return Number(value.toPrecision(2)).toString();
    }
    return String(whole);
  }

  if (1 - frac < FRACTION_TOLERANCE) {
    return String(whole + 1);
  }

  let bestFraction: { value: number; label: string } | null = null;
  let bestDiff = FRACTION_TOLERANCE;
  for (const candidate of CULINARY_FRACTIONS) {
    const diff = Math.abs(frac - candidate.value);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestFraction = candidate;
    }
  }

  if (bestFraction) {
    return whole > 0 ? `${whole} ${bestFraction.label}` : bestFraction.label;
  }

  const rounded = Number(value.toFixed(2));
  if (rounded <= 0) {
    return Number(value.toPrecision(2)).toString();
  }
  return rounded.toString();
}

export function roundScaledQuantity(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  const rounded = Math.round(value * 10000) / 10000;
  if (rounded > 0) return rounded;
  const sig = Number(value.toPrecision(2));
  return sig > 0 ? sig : 0.0001;
}

export function scaleQuantityValue(
  quantity: number,
  baseServings: number,
  targetServings: number
): number {
  if (
    !Number.isFinite(quantity) ||
    !Number.isFinite(baseServings) ||
    !Number.isFinite(targetServings) ||
    baseServings <= 0 ||
    targetServings <= 0
  ) {
    return quantity;
  }
  if (Math.abs(targetServings - baseServings) < 1e-9) {
    return quantity;
  }
  return roundScaledQuantity((quantity * targetServings) / baseServings);
}

function adjustUnitPlurality(rest: string, scaledQty: number): string {
  // Match optional parenthetical package size like " (15 oz)" before the unit word
  const match = rest.match(/^(\s*(?:\([^)]*\)\s*)?)([a-zA-Z]+)(.*)$/);
  if (!match) return rest;

  const [, prefix, word, suffix] = match;
  const lower = word.toLowerCase();
  const isPluralTarget = scaledQty > 1 + 1e-6;

  let replacement: string | null = null;
  if (isPluralTarget && lower in SINGULAR_TO_PLURAL_UNIT) {
    replacement = SINGULAR_TO_PLURAL_UNIT[lower];
  } else if (!isPluralTarget && lower in PLURAL_TO_SINGULAR_UNIT) {
    replacement = PLURAL_TO_SINGULAR_UNIT[lower];
  }

  if (!replacement) return rest;

  // Preserve leading capitalization if present
  const cased =
    word[0] && word[0] === word[0].toUpperCase() && word[0] !== word[0].toLowerCase()
      ? replacement[0].toUpperCase() + replacement.slice(1)
      : replacement;

  return `${prefix}${cased}${suffix}`;
}

export function scaleIngredientRawText(
  rawText: string,
  baseServings: number,
  targetServings: number
): string {
  if (
    !Number.isFinite(baseServings) ||
    !Number.isFinite(targetServings) ||
    baseServings <= 0 ||
    targetServings <= 0 ||
    Math.abs(targetServings - baseServings) < 1e-9
  ) {
    return rawText;
  }

  const bulletMatch = rawText.match(/^(\s*(?:[-•]|\*(?!\*))\s+)(.+)$/);
  const leadingPrefix = bulletMatch ? bulletMatch[1] : rawText.match(/^\s*/)?.[0] ?? "";
  const trimmed = (bulletMatch ? bulletMatch[2] : rawText).trim();
  if (!trimmed) return rawText;

  const scale = targetServings / baseServings;

  const rangeMatch = trimmed.match(LEADING_RANGE_REGEX);
  if (rangeMatch) {
    const [, rawQ1, dashSep, toSep, rawQ2, rest] = rangeMatch;
    const q1 = parseQuantityToken(rawQ1);
    const q2 = parseQuantityToken(rawQ2);
    if (q1 !== null && q2 !== null && q1 > 0 && q2 > 0) {
      const scaledQ1 = scaleQuantityValue(q1, baseServings, targetServings);
      const scaledQ2 = scaleQuantityValue(q2, baseServings, targetServings);
      const separator = dashSep ? dashSep : toSep ? ` ${toSep} ` : "-";
      const adjustedRest = adjustUnitPlurality(rest, scaledQ2);
      return `${leadingPrefix}${formatScaledQuantity(scaledQ1)}${separator}${formatScaledQuantity(scaledQ2)}${adjustedRest}`;
    }
  }

  const singleMatch = trimmed.match(LEADING_SINGLE_REGEX);
  if (!singleMatch) {
    return rawText;
  }

  const [, rawQty, afterQty] = singleMatch;
  // Do not rewrite hyphenated descriptors like "1-inch piece ginger" or "15-oz can"
  if (afterQty.startsWith("-")) {
    return rawText;
  }

  // Handle attached unit directly after number (e.g. "200g flour") while ignoring unrelated tokens
  if (afterQty.length > 0 && !/^\s/.test(afterQty)) {
    const attached = afterQty.match(ATTACHED_UNIT_REGEX);
    if (!attached || !KNOWN_ATTACHED_UNITS.has(attached[1].toLowerCase())) {
      return rawText;
    }
  }

  const parsedQty = parseQuantityToken(rawQty);
  if (parsedQty === null || parsedQty <= 0) {
    return rawText;
  }

  const scaledQty = parsedQty * scale;
  const formattedQty = formatScaledQuantity(scaledQty);
  const adjustedRest = adjustUnitPlurality(afterQty, scaledQty);
  return `${leadingPrefix}${formattedQty}${adjustedRest}`;
}

export interface ScalableRecipeIngredient {
  rawText: string;
  quantity: number | null;
  unit?: string | null;
}

export function scaleRecipeIngredient<T extends ScalableRecipeIngredient>(
  ingredient: T,
  baseServings: number,
  targetServings: number
): T {
  if (
    !Number.isFinite(baseServings) ||
    !Number.isFinite(targetServings) ||
    baseServings <= 0 ||
    targetServings <= 0 ||
    Math.abs(targetServings - baseServings) < 1e-9
  ) {
    return ingredient;
  }

  const nextQuantity =
    ingredient.quantity !== null &&
    ingredient.quantity !== undefined &&
    Number.isFinite(ingredient.quantity) &&
    ingredient.quantity > 0
      ? scaleQuantityValue(ingredient.quantity, baseServings, targetServings)
      : ingredient.quantity;

  const nextRawText = scaleIngredientRawText(
    ingredient.rawText,
    baseServings,
    targetServings
  );

  return {
    ...ingredient,
    quantity: nextQuantity,
    rawText: nextRawText,
  };
}

export function scaleRecipeIngredients<T extends ScalableRecipeIngredient>(
  ingredients: T[],
  baseServings: number,
  targetServings: number
): T[] {
  if (
    !Number.isFinite(baseServings) ||
    !Number.isFinite(targetServings) ||
    baseServings <= 0 ||
    targetServings <= 0 ||
    Math.abs(targetServings - baseServings) < 1e-9
  ) {
    return ingredients;
  }
  return ingredients.map((ing) =>
    scaleRecipeIngredient(ing, baseServings, targetServings)
  );
}
