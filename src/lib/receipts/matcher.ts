export interface CatalogMatchCandidate {
  storeItemId: string;
  productName: string;
  packageLabel: string;
  packageQty: number;
  packageUnit: string;
  priceCents: number;
  canonicalName: string;
  displayName: string;
  aliases: string[];
  receiptAliases: string[];
}

export interface ReceiptLineMatchResult {
  matchedStoreItemId: string | null;
  matchedProductName: string | null;
  matchedPackageLabel: string | null;
  matchedPackageQty: number | null;
  matchedPackageUnit: string | null;
  currentPriceCents: number | null;
  matchConfidence: "exact_alias" | "high" | "medium" | "none";
}

export function normalizeReceiptLabel(label: string): string {
  return label.trim().toUpperCase().replace(/\s+/g, " ");
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2)
  );
}

export function matchReceiptLineToCatalog(
  rawLabel: string,
  suggestedCanonicalName: string | undefined,
  catalog: CatalogMatchCandidate[]
): ReceiptLineMatchResult {
  const normLabel = normalizeReceiptLabel(rawLabel);

  // Tier 1: Exact learned receipt alias match
  for (const item of catalog) {
    const learned = item.receiptAliases.map((a) => normalizeReceiptLabel(a));
    if (learned.includes(normLabel)) {
      return {
        matchedStoreItemId: item.storeItemId,
        matchedProductName: item.productName,
        matchedPackageLabel: item.packageLabel,
        matchedPackageQty: item.packageQty,
        matchedPackageUnit: item.packageUnit,
        currentPriceCents: item.priceCents,
        matchConfidence: "exact_alias",
      };
    }
  }

  // Tier 2: Suggested canonical name or token overlap against product/canonical/aliases
  const suggestedNorm = suggestedCanonicalName?.trim().toLowerCase() ?? "";
  const labelTokens = tokenize(rawLabel);

  let bestItem: CatalogMatchCandidate | null = null;
  let bestScore = 0;

  for (const item of catalog) {
    let score = 0;

    if (
      suggestedNorm &&
      (item.canonicalName.toLowerCase() === suggestedNorm ||
        item.aliases.some((a) => a.toLowerCase() === suggestedNorm))
    ) {
      score += 0.85;
    }

    const itemTokens = tokenize(
      `${item.productName} ${item.displayName} ${item.canonicalName} ${item.aliases.join(" ")}`
    );
    let overlap = 0;
    for (const tok of labelTokens) {
      if (itemTokens.has(tok)) {
        overlap++;
      } else {
        // Handle receipt abbreviations (e.g., CHKN vs chicken, HVY vs heavy, SMK vs smoked)
        for (const it of itemTokens) {
          if (it.startsWith(tok) && tok.length >= 3) {
            overlap += 0.6;
            break;
          }
        }
      }
    }

    if (labelTokens.size > 0) {
      score = Math.max(score, overlap / labelTokens.size);
    }

    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  if (bestItem && bestScore >= 0.45) {
    return {
      matchedStoreItemId: bestItem.storeItemId,
      matchedProductName: bestItem.productName,
      matchedPackageLabel: bestItem.packageLabel,
      matchedPackageQty: bestItem.packageQty,
      matchedPackageUnit: bestItem.packageUnit,
      currentPriceCents: bestItem.priceCents,
      matchConfidence: bestScore >= 0.75 ? "high" : "medium",
    };
  }

  return {
    matchedStoreItemId: null,
    matchedProductName: null,
    matchedPackageLabel: null,
    matchedPackageQty: null,
    matchedPackageUnit: null,
    currentPriceCents: null,
    matchConfidence: "none",
  };
}
