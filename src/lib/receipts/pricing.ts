import { convertQuantity, getUnitFamily, normalizeUnit } from "@/lib/pricing/units";

export type ReceiptPricingBasis = "unit" | "per_lb" | "per_oz";

export interface ReceiptPriceInput {
  pricingBasis?: ReceiptPricingBasis | null;
  quantity?: number | null;
  priceCents: number;
  unitPriceCents?: number | null;
  weight?: number | null;
}

export interface CatalogPackageSpec {
  packageQty: number;
  packageUnit: string;
}

export interface NormalizedCatalogPriceResult {
  pricingBasis: ReceiptPricingBasis;
  effectiveUnitPriceCents: number | null;
  effectiveWeight: number | null;
  catalogPriceCents: number;
  wasConverted: boolean;
  warning: string | null;
}

/**
 * Converts a receipt line item (unit, per-lb, or per-oz) into the matched
 * store catalog item's package price without double-scaling fixed-weight bags.
 */
export function normalizeReceiptPriceForCatalog(
  line: ReceiptPriceInput,
  catalogPackage: CatalogPackageSpec | null
): NormalizedCatalogPriceResult {
  const pricingBasis: ReceiptPricingBasis =
    line.pricingBasis === "per_lb" || line.pricingBasis === "per_oz"
      ? line.pricingBasis
      : "unit";

  const lineTotalCents =
    Number.isFinite(line.priceCents) && line.priceCents >= 0
      ? Math.round(line.priceCents)
      : 0;

  const quantity =
    typeof line.quantity === "number" && Number.isFinite(line.quantity) && line.quantity > 0
      ? line.quantity
      : 1;

  const explicitUnitPrice =
    typeof line.unitPriceCents === "number" &&
    Number.isFinite(line.unitPriceCents) &&
    line.unitPriceCents >= 0
      ? Math.round(line.unitPriceCents)
      : null;

  const explicitWeight =
    typeof line.weight === "number" && Number.isFinite(line.weight) && line.weight > 0
      ? line.weight
      : null;

  if (pricingBasis === "unit") {
    const effectiveUnitPriceCents =
      explicitUnitPrice !== null
        ? explicitUnitPrice
        : quantity > 1
          ? Math.round(lineTotalCents / quantity)
          : lineTotalCents;

    return {
      pricingBasis: "unit",
      effectiveUnitPriceCents,
      effectiveWeight: null,
      catalogPriceCents: effectiveUnitPriceCents,
      wasConverted: false,
      warning: null,
    };
  }

  const rateUnit = pricingBasis === "per_lb" ? "lb" : "oz";
  let effectiveWeight: number | null = explicitWeight;
  if (effectiveWeight === null && quantity > 0 && quantity !== 1) {
    effectiveWeight = quantity;
  } else if (
    effectiveWeight === null &&
    explicitUnitPrice !== null &&
    explicitUnitPrice > 0 &&
    lineTotalCents > 0
  ) {
    effectiveWeight = Number((lineTotalCents / explicitUnitPrice).toFixed(3));
  }

  const exactRateCents =
    explicitUnitPrice !== null
      ? explicitUnitPrice
      : effectiveWeight !== null && effectiveWeight > 0
        ? lineTotalCents / effectiveWeight
        : null;

  const effectiveUnitPriceCents =
    exactRateCents !== null ? Math.round(exactRateCents) : null;

  if (!catalogPackage) {
    return {
      pricingBasis,
      effectiveUnitPriceCents,
      effectiveWeight,
      catalogPriceCents: effectiveUnitPriceCents ?? lineTotalCents,
      wasConverted: false,
      warning: null,
    };
  }

  const normPkgUnit = normalizeUnit(catalogPackage.packageUnit);

  if (exactRateCents === null) {
    return {
      pricingBasis,
      effectiveUnitPriceCents: null,
      effectiveWeight,
      catalogPriceCents: lineTotalCents,
      wasConverted: false,
      warning: `Enter weight or per-${rateUnit} rate to convert to ${catalogPackage.packageQty} ${normPkgUnit}`,
    };
  }

  if (
    !Number.isFinite(catalogPackage.packageQty) ||
    catalogPackage.packageQty <= 0 ||
    getUnitFamily(normPkgUnit) !== "mass"
  ) {
    return {
      pricingBasis,
      effectiveUnitPriceCents,
      effectiveWeight,
      catalogPriceCents: lineTotalCents,
      wasConverted: false,
      warning: `Catalog item uses "${normPkgUnit}" (not weight) — switch to Flat / Unit or update the catalog unit.`,
    };
  }

  const converted = convertQuantity(catalogPackage.packageQty, normPkgUnit, rateUnit);
  if (converted.value === null) {
    return {
      pricingBasis,
      effectiveUnitPriceCents,
      effectiveWeight,
      catalogPriceCents: lineTotalCents,
      wasConverted: false,
      warning: `Unable to convert ${catalogPackage.packageQty} ${normPkgUnit} to ${rateUnit}.`,
    };
  }

  return {
    pricingBasis,
    effectiveUnitPriceCents,
    effectiveWeight,
    catalogPriceCents: Math.round(exactRateCents * converted.value),
    wasConverted: true,
    warning: null,
  };
}

/**
 * Computes the implied per-lb price in cents for a mass-packaged catalog item,
 * or null if the item does not use a valid mass unit.
 */
export function getCatalogPricePerLbCents(
  priceCents: number,
  packageQty: number,
  packageUnit: string
): number | null {
  if (
    !Number.isFinite(priceCents) ||
    priceCents < 0 ||
    !Number.isFinite(packageQty) ||
    packageQty <= 0
  ) {
    return null;
  }
  const normUnit = normalizeUnit(packageUnit);
  if (getUnitFamily(normUnit) !== "mass") return null;
  const inLb = convertQuantity(packageQty, normUnit, "lb");
  if (inLb.value === null || inLb.value <= 0) return null;
  return Math.round(priceCents / inLb.value);
}

/**
 * Converts a per-lb price in cents into the total package price in cents for a
 * mass-packaged catalog item, or null if the item does not use a valid mass unit.
 */
export function convertPerLbToCatalogPackageCents(
  pricePerLbCents: number,
  packageQty: number,
  packageUnit: string
): number | null {
  if (
    !Number.isFinite(pricePerLbCents) ||
    pricePerLbCents < 0 ||
    !Number.isFinite(packageQty) ||
    packageQty <= 0
  ) {
    return null;
  }
  const normUnit = normalizeUnit(packageUnit);
  if (getUnitFamily(normUnit) !== "mass") return null;
  const inLb = convertQuantity(packageQty, normUnit, "lb");
  if (inLb.value === null || inLb.value <= 0) return null;
  return Math.round(pricePerLbCents * inLb.value);
}
