export interface CanonicalMatchCandidate {
  id: string;
  canonicalName: string;
  displayName: string;
  aliases: string[];
  hasStoreItem?: boolean;
}

const FREE_INGREDIENTS = new Set([
  "water",
  "tap water",
  "cold water",
  "warm water",
  "hot water",
  "boiling water",
  "ice",
  "ice water",
  "ice cubes",
]);

const SPELLING_NORMALIZATIONS: Array<[RegExp, string]> = [
  [/[’‘]/g, "'"],
  [/[“”]/g, '"'],
  [/\byoghurt\b/g, "yogurt"],
  [/\bchilli\b/g, "chili"],
  [/\btumeric\b/g, "turmeric"],
  [/\bcatsup\b/g, "ketchup"],
  [/\bjalapeño\b/g, "jalapeno"],
  [/\bsourcream\b/g, "sour cream"],
];

const LEADING_DESCRIPTORS_REGEX =
  /^(?:(?:a\s+)?(?:pinch|dash|splash|handful|squeeze|sprinkle)\s+of|fresh|freshly|dried|ground|plain|full[- ]fat|low[- ]fat|non[- ]fat|fat[- ]free|boneless|skinless|shredded|grated|chopped|minced|sliced|diced|melted|softened|large|medium|small|extra|pure|organic|raw|whole|thickened)\s+/i;

const TRAILING_DESCRIPTORS_REGEX =
  /\s+(?:to taste|for garnish|for serving|optional|divided|powder|fillets?)$/i;

const SAFE_PANTRY_LEADING_REGEX =
  /^(?:(?:a\s+)?(?:pinch|dash|splash|handful|squeeze|sprinkle)\s+of|fresh|freshly|chopped|minced|sliced|diced|melted|softened|grated|shredded|cracked|large|medium|small|organic|pure|raw)\s+/i;

const SAFE_PANTRY_TRAILING_REGEX =
  /\s+(?:to taste|for garnish|for serving|optional|divided)$/i;

export function normalizeIngredientText(raw: string): string {
  let s = raw.trim().toLowerCase();
  for (const [pattern, replacement] of SPELLING_NORMALIZATIONS) {
    s = s.replace(pattern, replacement);
  }
  s = s.replace(/^\/\s*(?:\d+(?:\.\d+)?\s*(?:g|kg|ml|l|oz|lb)\b\s*)?/i, "");
  s = s.replace(/[^a-z0-9'\s/-]/g, " ");
  s = s.replace(/\s+/g, " ").trim();
  return s;
}

export function isFreeIngredient(raw: string): boolean {
  const norm = normalizeIngredientText(raw);
  return FREE_INGREDIENTS.has(norm);
}

function singularizeToken(token: string): string {
  if (token.length <= 3) return token;
  if (token.endsWith("ies") && token.length > 4) {
    return token.slice(0, -3) + "y";
  }
  if (token.endsWith("oes") && token.length > 4) {
    return token.slice(0, -2);
  }
  if (token.endsWith("ches") || token.endsWith("shes") || token.endsWith("xes") || token.endsWith("ses")) {
    return token.slice(0, -2);
  }
  if (token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

function singularizePhrase(phrase: string): string {
  return phrase
    .split(" ")
    .filter(Boolean)
    .map(singularizeToken)
    .join(" ");
}

function stripWithPatterns(phrase: string, leading: RegExp, trailing: RegExp): string {
  let prev = "";
  let cur = phrase.trim();
  while (cur !== prev) {
    prev = cur;
    cur = cur.replace(leading, "").trim();
    cur = cur.replace(trailing, "").trim();
  }
  return cur;
}

function stripDescriptors(phrase: string): string {
  return stripWithPatterns(phrase, LEADING_DESCRIPTORS_REGEX, TRAILING_DESCRIPTORS_REGEX);
}

function stripSafePantryQualifiers(phrase: string): string {
  return stripWithPatterns(phrase, SAFE_PANTRY_LEADING_REGEX, SAFE_PANTRY_TRAILING_REGEX);
}

function expandVariantsWithStripper(
  rawName: string,
  stripFn: (phrase: string) => string
): string[] {
  const base = normalizeIngredientText(rawName);
  if (!base) return [];

  const variants: string[] = [];
  const pushUnique = (val: string) => {
    const clean = val.replace(/\s+/g, " ").trim();
    if (clean && !variants.includes(clean)) variants.push(clean);
  };

  pushUnique(base);
  pushUnique(stripFn(base));

  // Split on " or ", "/", and ","
  const rawSegments = base
    .split(/\s+or\s+|\/|,/i)
    .map((s) => s.trim())
    .filter(Boolean);

  if (rawSegments.length > 1) {
    // Handle patterns like "heavy / thickened cream" -> carry trailing noun to earlier adjective-only segment
    const lastSeg = rawSegments[rawSegments.length - 1];
    const lastWords = lastSeg.split(" ").filter(Boolean);
    if (lastWords.length >= 2) {
      const trailingNoun = lastWords[lastWords.length - 1];
      for (const seg of rawSegments.slice(0, -1)) {
        const segWords = seg.split(" ").filter(Boolean);
        if (segWords.length === 1) {
          pushUnique(`${seg} ${trailingNoun}`);
        }
      }
    }

    for (const seg of rawSegments) {
      pushUnique(seg);
      pushUnique(stripFn(seg));
    }
  }

  return variants;
}

function expandQueryVariants(rawName: string): string[] {
  return expandVariantsWithStripper(rawName, stripDescriptors);
}

/**
 * Extracts exact and singularized match keys using only non-identity-changing
 * culinary qualifiers so pantry fallback matching never conflates distinct
 * ingredients (e.g. garlic vs garlic powder, butter vs peanut butter).
 */
export function extractHighPrecisionMatchKeys(rawName: string): {
  exact: string[];
  singular: string[];
} {
  const exact = expandVariantsWithStripper(rawName, stripSafePantryQualifiers);
  const singular: string[] = [];
  for (const variant of exact) {
    const sing = singularizePhrase(variant);
    if (sing && !singular.includes(sing)) {
      singular.push(sing);
    }
  }
  return { exact, singular };
}

/**
 * High-precision canonical matcher for pantry fallback & reconciliation.
 * Runs only exact and singular/plural matching across candidate names/aliases
 * without Stage-3 token-subset matching or identity-changing descriptor stripping.
 */
export function matchPantryCanonicalByName(
  queryNames: string[],
  candidates: CanonicalMatchCandidate[]
): CanonicalMatchCandidate | null {
  if (queryNames.length === 0 || candidates.length === 0) return null;

  const queryExact: string[] = [];
  const querySingular: string[] = [];
  for (const name of queryNames) {
    if (!name.trim()) continue;
    const keys = extractHighPrecisionMatchKeys(name);
    for (const ex of keys.exact) {
      if (!queryExact.includes(ex)) queryExact.push(ex);
    }
    for (const sg of keys.singular) {
      if (!querySingular.includes(sg)) querySingular.push(sg);
    }
  }

  if (queryExact.length === 0) return null;

  const candidateKeys = candidates.map((c) => {
    const exactSet = new Set<string>();
    const singularSet = new Set<string>();
    for (const rawKey of [c.canonicalName, c.displayName, ...c.aliases]) {
      if (!rawKey.trim()) continue;
      const keys = extractHighPrecisionMatchKeys(rawKey);
      for (const ex of keys.exact) exactSet.add(ex);
      for (const sg of keys.singular) singularSet.add(sg);
    }
    return { candidate: c, exactSet, singularSet };
  });

  // Stage 1: Exact match across high-precision variants
  for (const qx of queryExact) {
    for (const entry of candidateKeys) {
      if (entry.exactSet.has(qx)) {
        return entry.candidate;
      }
    }
  }

  // Stage 2: Singular/plural match across high-precision variants
  for (const qs of querySingular) {
    for (const entry of candidateKeys) {
      if (entry.singularSet.has(qs)) {
        return entry.candidate;
      }
    }
  }

  return null;
}

function tokenize(phrase: string): string[] {
  return phrase
    .replace(/\//g, " ")
    .split(/\s+/)
    .map((t) => singularizeToken(t.replace(/'/g, "")))
    .filter((t) => t.length >= 2);
}

/**
 * Matches an ingredient name against canonical ingredient candidates,
 * preferring candidates that are priced in the active store catalog.
 */
export function matchCanonicalIngredient(
  rawName: string,
  candidates: CanonicalMatchCandidate[]
): CanonicalMatchCandidate | null {
  if (!rawName.trim() || candidates.length === 0) return null;

  const variants = expandQueryVariants(rawName);
  if (variants.length === 0) return null;

  // Sort so priced candidates win ties cleanly
  const sorted = [...candidates].sort((a, b) => {
    const aPriced = a.hasStoreItem ? 1 : 0;
    const bPriced = b.hasStoreItem ? 1 : 0;
    return bPriced - aPriced;
  });

  // Precompute normalized keys per candidate
  const candidateKeys = sorted.map((c) => {
    const keys = [c.canonicalName, c.displayName, ...c.aliases]
      .map((k) => normalizeIngredientText(k))
      .filter(Boolean);
    const uniqueKeys = Array.from(new Set(keys));
    return {
      candidate: c,
      exactSet: new Set(uniqueKeys),
      singularSet: new Set(uniqueKeys.map(singularizePhrase)),
      keyTokensList: uniqueKeys.map((k) => tokenize(k)),
    };
  });

  // Stage 1: Exact match across expanded variants
  for (const variant of variants) {
    for (const entry of candidateKeys) {
      if (entry.exactSet.has(variant)) {
        return entry.candidate;
      }
    }
  }

  // Stage 2: Singular/plural match across expanded variants
  for (const variant of variants) {
    const singVariant = singularizePhrase(variant);
    for (const entry of candidateKeys) {
      if (entry.singularSet.has(singVariant)) {
        return entry.candidate;
      }
    }
  }

  // Stage 3: High-precision token containment (all tokens of a multi-word canonical key appear in query)
  let bestMatch: { candidate: CanonicalMatchCandidate; score: number } | null = null;
  for (const variant of variants) {
    const queryTokens = new Set(tokenize(variant));
    if (queryTokens.size === 0) continue;

    for (const entry of candidateKeys) {
      for (const keyTokens of entry.keyTokensList) {
        if (keyTokens.length === 0) continue;

        // Avoid overly broad 1-token matches unless the query itself only has 1-2 tokens
        if (keyTokens.length === 1 && queryTokens.size > 2) continue;

        const allPresent = keyTokens.every((kt) => queryTokens.has(kt));
        if (!allPresent) continue;

        // Score higher for more matched key tokens and priced store items
        const coverage = keyTokens.length / queryTokens.size;
        const score =
          keyTokens.length * 10 +
          coverage * 5 +
          (entry.candidate.hasStoreItem ? 2 : 0);

        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { candidate: entry.candidate, score };
        }
      }
    }
  }

  return bestMatch?.candidate ?? null;
}
