export type UnitFamily = "volume" | "mass" | "count";

export interface DensityHints {
  gramsPerCup?: number | null;
  gramsPerEach?: number | null;
  category?: string;
}

const VOLUME_TO_ML: Record<string, number> = {
  tsp: 4.92892159375,
  tbsp: 14.78676478125,
  fl_oz: 29.5735295625,
  cup: 236.5882365,
  pint: 473.176473,
  quart: 946.352946,
  gallon: 3785.411784,
  ml: 1,
  l: 1000,
};

const MASS_TO_G: Record<string, number> = {
  g: 1,
  kg: 1000,
  oz: 28.349523125,
  lb: 453.59237,
};

const COUNT_UNITS = new Set([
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
]);

const UNIT_ALIASES: Record<string, string> = {
  t: "tsp",
  tsp: "tsp",
  tsps: "tsp",
  teaspoon: "tsp",
  teaspoons: "tsp",
  tbsp: "tbsp",
  tbsps: "tbsp",
  tbs: "tbsp",
  tablespoon: "tbsp",
  tablespoons: "tbsp",
  "fl oz": "fl_oz",
  "fl. oz": "fl_oz",
  "fl. oz.": "fl_oz",
  fl_oz: "fl_oz",
  floz: "fl_oz",
  "fluid ounce": "fl_oz",
  "fluid ounces": "fl_oz",
  c: "cup",
  cup: "cup",
  cups: "cup",
  pt: "pint",
  pint: "pint",
  pints: "pint",
  qt: "quart",
  quart: "quart",
  quarts: "quart",
  gal: "gallon",
  gallon: "gallon",
  gallons: "gallon",
  ml: "ml",
  milliliter: "ml",
  milliliters: "ml",
  l: "l",
  liter: "l",
  liters: "l",
  g: "g",
  gram: "g",
  grams: "g",
  kg: "kg",
  kilogram: "kg",
  kilograms: "kg",
  oz: "oz",
  ounce: "oz",
  ounces: "oz",
  lb: "lb",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
  each: "each",
  ea: "each",
  whole: "each",
  piece: "each",
  pieces: "each",
  clove: "clove",
  cloves: "clove",
  bunch: "bunch",
  bunches: "bunch",
  can: "can",
  cans: "can",
  jar: "jar",
  jars: "jar",
  pack: "pack",
  packs: "pack",
  package: "pack",
  packages: "pack",
  loaf: "loaf",
  loaves: "loaf",
  bottle: "bottle",
  bottles: "bottle",
  bag: "bag",
  bags: "bag",
  box: "box",
  boxes: "box",
  stick: "stick",
  sticks: "stick",
};

export function normalizeUnit(unit: string | null | undefined): string {
  if (!unit) return "each";
  const cleaned = unit.trim().toLowerCase().replace(/\.$/, "");
  return UNIT_ALIASES[cleaned] ?? cleaned;
}

export function getUnitFamily(unit: string): UnitFamily | null {
  const norm = normalizeUnit(unit);
  if (norm in VOLUME_TO_ML) return "volume";
  if (norm in MASS_TO_G) return "mass";
  if (COUNT_UNITS.has(norm)) return "count";
  return null;
}

function getFallbackGramsPerCup(category?: string): number {
  const cat = (category ?? "").toLowerCase();
  if (cat.includes("spice") || cat.includes("herb")) return 110;
  if (cat.includes("produce")) return 130;
  if (cat.includes("baking")) return 140;
  return 236.5882365;
}

export function convertQuantity(
  qty: number,
  fromUnitRaw: string | null | undefined,
  toUnitRaw: string,
  hints?: DensityHints
): { value: number | null; usedFallbackDensity: boolean } {
  const fromUnit = normalizeUnit(fromUnitRaw);
  const toUnit = normalizeUnit(toUnitRaw);

  if (!Number.isFinite(qty) || qty < 0) {
    return { value: null, usedFallbackDensity: false };
  }

  if (fromUnit === toUnit) {
    return { value: qty, usedFallbackDensity: false };
  }

  // Stick of butter helper (1 stick = 4 oz = 0.5 cup)
  if (fromUnit === "stick") {
    const asOz = qty * 4;
    return convertQuantity(asOz, "oz", toUnit, hints);
  }
  if (toUnit === "stick") {
    const inOz = convertQuantity(qty, fromUnit, "oz", hints);
    if (inOz.value === null) return { value: null, usedFallbackDensity: false };
    return { value: inOz.value / 4, usedFallbackDensity: inOz.usedFallbackDensity };
  }

  const fromFamily = getUnitFamily(fromUnit);
  const toFamily = getUnitFamily(toUnit);

  if (!fromFamily || !toFamily) {
    return { value: null, usedFallbackDensity: false };
  }

  // Same family conversion
  if (fromFamily === "volume" && toFamily === "volume") {
    const ml = qty * VOLUME_TO_ML[fromUnit];
    return { value: ml / VOLUME_TO_ML[toUnit], usedFallbackDensity: false };
  }

  if (fromFamily === "mass" && toFamily === "mass") {
    const grams = qty * MASS_TO_G[fromUnit];
    return { value: grams / MASS_TO_G[toUnit], usedFallbackDensity: false };
  }

  if (fromFamily === "count" && toFamily === "count") {
    // Only direct 1:1 for compatible generic counts or identical units (checked above)
    if (fromUnit === "each" || toUnit === "each") {
      return { value: qty, usedFallbackDensity: false };
    }
    return { value: null, usedFallbackDensity: false };
  }

  // Cross-family: Volume <-> Mass via gramsPerCup
  if (
    (fromFamily === "volume" && toFamily === "mass") ||
    (fromFamily === "mass" && toFamily === "volume")
  ) {
    const hasExplicitDensity = typeof hints?.gramsPerCup === "number" && hints.gramsPerCup > 0;
    const gramsPerCup = hasExplicitDensity
      ? hints!.gramsPerCup!
      : getFallbackGramsPerCup(hints?.category);
    const gramsPerMl = gramsPerCup / VOLUME_TO_ML.cup;

    if (fromFamily === "volume" && toFamily === "mass") {
      const ml = qty * VOLUME_TO_ML[fromUnit];
      const grams = ml * gramsPerMl;
      return {
        value: grams / MASS_TO_G[toUnit],
        usedFallbackDensity: !hasExplicitDensity,
      };
    } else {
      const grams = qty * MASS_TO_G[fromUnit];
      const ml = grams / gramsPerMl;
      return {
        value: ml / VOLUME_TO_ML[toUnit],
        usedFallbackDensity: !hasExplicitDensity,
      };
    }
  }

  // Cross-family: Count <-> Mass via gramsPerEach
  if (
    (fromFamily === "count" && toFamily === "mass") ||
    (fromFamily === "mass" && toFamily === "count")
  ) {
    const hasEachWeight = typeof hints?.gramsPerEach === "number" && hints.gramsPerEach > 0;
    const gramsPerEach = hasEachWeight ? hints!.gramsPerEach! : 150;

    if (fromFamily === "count" && toFamily === "mass") {
      const grams = qty * gramsPerEach;
      return {
        value: grams / MASS_TO_G[toUnit],
        usedFallbackDensity: !hasEachWeight,
      };
    } else {
      const grams = qty * MASS_TO_G[fromUnit];
      return {
        value: grams / gramsPerEach,
        usedFallbackDensity: !hasEachWeight,
      };
    }
  }

  // Cross-family: Count <-> Volume (using gramsPerEach + gramsPerCup if available)
  if (
    (fromFamily === "count" && toFamily === "volume") ||
    (fromFamily === "volume" && toFamily === "count")
  ) {
    if (
      typeof hints?.gramsPerEach === "number" &&
      hints.gramsPerEach > 0 &&
      typeof hints?.gramsPerCup === "number" &&
      hints.gramsPerCup > 0
    ) {
      const gramsPerMl = hints.gramsPerCup / VOLUME_TO_ML.cup;
      if (fromFamily === "count") {
        const grams = qty * hints.gramsPerEach;
        const ml = grams / gramsPerMl;
        return { value: ml / VOLUME_TO_ML[toUnit], usedFallbackDensity: false };
      } else {
        const ml = qty * VOLUME_TO_ML[fromUnit];
        const grams = ml * gramsPerMl;
        return { value: grams / hints.gramsPerEach, usedFallbackDensity: false };
      }
    }
  }

  return { value: null, usedFallbackDensity: false };
}

export function formatQty(value: number): string {
  if (Math.abs(value - Math.round(value)) < 1e-4) {
    return String(Math.round(value));
  }
  return Number(value.toFixed(2)).toString();
}
