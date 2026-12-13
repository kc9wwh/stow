"use client";

import React, { useState } from "react";
import { AlertTriangle, Camera, CheckCircle2, Receipt, Sparkles, X } from "lucide-react";
import { fileToImageInput, formatCents } from "@/lib/format";
import { parseDollarsToCents, parseNumericDraft } from "@/lib/numeric-input";
import { formatQty } from "@/lib/pricing/units";
import {
  normalizeReceiptPriceForCatalog,
  type ReceiptPricingBasis,
} from "@/lib/receipts/pricing";
import { useApp } from "@/components/providers/AppProvider";
import { NumericInput } from "@/components/ui/NumericInput";

interface CatalogOption {
  storeItemId: string;
  productName: string;
  packageLabel: string;
  packageQty: number;
  packageUnit: string;
  priceCents: number;
}

interface AisleOption {
  id: string;
  name: string;
  aisleNumber: string | null;
}

interface SuggestedShopItem {
  id: string;
  displayName: string;
  aisleId: string | null;
}

interface ScannedLinePayload {
  rawLabel: string;
  quantity: number;
  priceCents: number;
  pricingBasis?: ReceiptPricingBasis;
  unitPriceCents?: number | null;
  weight?: number | null;
  suggestedCanonicalName?: string;
  suggestedShoppingListItem?: SuggestedShopItem | null;
  matchedStoreItemId: string | null;
  matchedProductName: string | null;
  matchedPackageLabel?: string | null;
  matchedPackageQty?: number | null;
  matchedPackageUnit?: string | null;
  currentPriceCents: number | null;
  matchConfidence: "exact_alias" | "high" | "medium" | "none";
}

interface ScannedLine {
  rawLabel: string;
  quantity: number;
  priceCents: number;
  pricingBasis: ReceiptPricingBasis;
  unitPriceCents: number | null;
  weight: number | null;
  suggestedCanonicalName?: string;
  suggestedShoppingListItem: SuggestedShopItem | null;
  matchedStoreItemId: string | null;
  matchedProductName: string | null;
  matchedPackageLabel: string | null;
  matchedPackageQty: number | null;
  matchedPackageUnit: string | null;
  currentPriceCents: number | null;
  matchConfidence: "exact_alias" | "high" | "medium" | "none";
  updateCatalogPrice: boolean;
  learnAlias: boolean;
  createCatalogItem: boolean;
  newProductName: string;
  newAisleId: string;
  newPackageLabel: string;
  quantityInput: string;
  weightInput: string;
  unitPriceInput: string;
  totalPriceInput: string;
}

function toCleanCatalogName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function defaultPackageLabelForBasis(basis: ReceiptPricingBasis): string {
  if (basis === "per_lb") return "1 lb";
  if (basis === "per_oz") return "1 oz";
  return "1 item";
}

function defaultPackageUnitForBasis(basis: ReceiptPricingBasis): "lb" | "oz" | "each" {
  if (basis === "per_lb") return "lb";
  if (basis === "per_oz") return "oz";
  return "each";
}

function getCatalogPackage(
  line: Pick<ScannedLine, "matchedStoreItemId" | "matchedPackageQty" | "matchedPackageUnit">,
  catalogOptions: CatalogOption[]
) {
  const opt = catalogOptions.find((o) => o.storeItemId === line.matchedStoreItemId);
  if (opt) {
    return { packageQty: opt.packageQty, packageUnit: opt.packageUnit };
  }
  if (line.matchedPackageQty !== null && line.matchedPackageUnit !== null) {
    return {
      packageQty: line.matchedPackageQty,
      packageUnit: line.matchedPackageUnit,
    };
  }
  return null;
}

export function ReceiptScannerModal({
  open,
  shoppingListId,
  estimatedTotalCents,
  onClose,
  onSaved,
}: {
  open: boolean;
  shoppingListId: string | null;
  estimatedTotalCents: number | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { activeUser, aiStatus, notify } = useApp();
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [imageInput, setImageInput] = useState<{ base64: string; mimeType: string } | null>(
    null
  );

  const [tripDate, setTripDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [actualTotalDollars, setActualTotalDollars] = useState("");
  const [lines, setLines] = useState<ScannedLine[] | null>(null);
  const [catalogOptions, setCatalogOptions] = useState<CatalogOption[]>([]);
  const [aisles, setAisles] = useState<AisleOption[]>([]);
  const [markCompleted, setMarkCompleted] = useState(true);
  const [usedMock, setUsedMock] = useState(false);

  if (!open) return null;

  const runScan = async (images: Array<{ base64: string; mimeType: string }>) => {
    setScanning(true);
    try {
      const res = await fetch("/api/ai/scan-receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shoppingListId, images }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Receipt scan failed");

      const nextCatalogOptions: CatalogOption[] = json.catalogOptions ?? [];
      const nextAisles: AisleOption[] = json.aisles ?? [];
      setTripDate(json.result.tripDate);
      setActualTotalDollars((json.result.actualTotalCents / 100).toFixed(2));
      setCatalogOptions(nextCatalogOptions);
      setAisles(nextAisles);
      setUsedMock(Boolean(json.aiStatus?.isMock));
      setLines(
        ((json.result.lineItems ?? []) as ScannedLinePayload[]).map((l) => {
          const pricingBasis: ReceiptPricingBasis = l.pricingBasis ?? "unit";
          const pkg = getCatalogPackage(
            {
              matchedStoreItemId: l.matchedStoreItemId,
              matchedPackageQty: l.matchedPackageQty ?? null,
              matchedPackageUnit: l.matchedPackageUnit ?? null,
            },
            nextCatalogOptions
          );
          const normalized = normalizeReceiptPriceForCatalog(
            {
              pricingBasis,
              quantity: l.quantity,
              priceCents: l.priceCents,
              unitPriceCents: l.unitPriceCents ?? null,
              weight: l.weight ?? null,
            },
            pkg
          );

          const suggestedShop = l.suggestedShoppingListItem ?? null;
          const defaultName =
            suggestedShop?.displayName ||
            (l.suggestedCanonicalName
              ? toCleanCatalogName(l.suggestedCanonicalName)
              : toCleanCatalogName(l.rawLabel));
          const defaultAisleId =
            suggestedShop?.aisleId || nextAisles[0]?.id || "";
          const defaultPkgLabel = defaultPackageLabelForBasis(
            normalized.pricingBasis
          );

          return {
            rawLabel: l.rawLabel,
            quantity: l.quantity ?? 1,
            priceCents: l.priceCents,
            pricingBasis: normalized.pricingBasis,
            unitPriceCents: normalized.effectiveUnitPriceCents,
            weight: normalized.effectiveWeight,
            suggestedCanonicalName: l.suggestedCanonicalName,
            suggestedShoppingListItem: suggestedShop,
            matchedStoreItemId: l.matchedStoreItemId,
            matchedProductName: l.matchedProductName,
            matchedPackageLabel: l.matchedPackageLabel ?? null,
            matchedPackageQty: l.matchedPackageQty ?? null,
            matchedPackageUnit: l.matchedPackageUnit ?? null,
            currentPriceCents: l.currentPriceCents,
            matchConfidence: l.matchConfidence,
            updateCatalogPrice: Boolean(l.matchedStoreItemId) && !normalized.warning,
            learnAlias: Boolean(l.matchedStoreItemId),
            createCatalogItem:
              !l.matchedStoreItemId &&
              Boolean(suggestedShop) &&
              !normalized.warning,
            newProductName: defaultName,
            newAisleId: defaultAisleId,
            newPackageLabel: defaultPkgLabel,
            quantityInput: String(l.quantity ?? 1),
            weightInput:
              normalized.effectiveWeight !== null ? String(normalized.effectiveWeight) : "",
            unitPriceInput:
              normalized.effectiveUnitPriceCents !== null
                ? (normalized.effectiveUnitPriceCents / 100).toFixed(2)
                : "",
            totalPriceInput: (l.priceCents / 100).toFixed(2),
          };
        })
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to scan receipt", "error");
    } finally {
      setScanning(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const img = await fileToImageInput(file);
    setImageInput(img);
    await runScan([img]);
  };

  const totalResult = parseDollarsToCents(actualTotalDollars);

  const updateLine = (idx: number, updater: (row: ScannedLine) => ScannedLine) => {
    setLines((prev) =>
      prev ? prev.map((row, rIdx) => (rIdx === idx ? updater(row) : row)) : prev
    );
  };

  const handleConfirmSave = async () => {
    if (!lines) return;
    if (!totalResult.valid || totalResult.cents === null) {
      notify("Please enter a valid receipt total.", "error");
      return;
    }
    setSaving(true);
    try {
      const actualTotalCents = totalResult.cents;
      const res = await fetch("/api/trips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shoppingListId,
          tripDate,
          estimatedTotalCents,
          actualTotalCents,
          entryMethod: "receipt_scan",
          userId: activeUser?.id ?? null,
          receiptImageBase64: imageInput?.base64 ?? null,
          receiptImageMimeType: imageInput?.mimeType,
          markListCompleted: markCompleted,
          lineItems: lines.map((l) => {
            const pkg =
              getCatalogPackage(l, catalogOptions) ??
              (l.createCatalogItem
                ? {
                    packageQty: 1,
                    packageUnit: defaultPackageUnitForBasis(l.pricingBasis),
                  }
                : null);
            const normalized = normalizeReceiptPriceForCatalog(
              {
                pricingBasis: l.pricingBasis,
                quantity: l.quantity,
                priceCents: l.priceCents,
                unitPriceCents: l.unitPriceCents,
                weight: l.weight,
              },
              pkg
            );
            const shouldCreateCatalog =
              !l.matchedStoreItemId &&
              l.createCatalogItem &&
              !normalized.warning &&
              Boolean(l.newProductName.trim()) &&
              Boolean(l.newAisleId);

            return {
              storeItemId: l.matchedStoreItemId,
              rawReceiptLabel: l.rawLabel,
              quantity: l.quantity,
              priceCents: l.priceCents,
              pricingBasis: l.pricingBasis,
              unitPriceCents: l.unitPriceCents,
              weight: l.weight,
              updateCatalogPrice:
                l.updateCatalogPrice && Boolean(l.matchedStoreItemId) && !normalized.warning,
              learnAlias: shouldCreateCatalog || (l.learnAlias && Boolean(l.matchedStoreItemId)),
              createCatalogItem: shouldCreateCatalog
                ? {
                    productName: l.newProductName.trim(),
                    canonicalName:
                      l.suggestedShoppingListItem?.displayName.trim().toLowerCase() ||
                      l.suggestedCanonicalName?.trim().toLowerCase() ||
                      l.newProductName.trim().toLowerCase(),
                    aisleId: l.newAisleId,
                    packageLabel: l.newPackageLabel.trim() || undefined,
                    packageQty: 1,
                    packageUnit:
                      l.pricingBasis === "per_lb"
                        ? ("lb" as const)
                        : l.pricingBasis === "per_oz"
                          ? ("oz" as const)
                          : ("each" as const),
                  }
                : null,
            };
          }),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save trip");

      const createdMsg =
        json.createdCatalogItemsCount > 0
          ? `, added ${json.createdCatalogItemsCount} new catalog ${
              json.createdCatalogItemsCount === 1 ? "item" : "items"
            }`
          : "";
      notify(
        `Trip logged! Updated ${json.updatedPricesCount} catalog prices${createdMsg} & learned ${json.learnedAliasesCount} receipt aliases.`
      );
      setLines(null);
      onSaved();
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save trip", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Receipt className="h-5 w-5 text-emerald-600" />
            <h3 className="text-base font-bold">Receipt Scanner</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1 hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!lines ? (
          <div className="space-y-4 py-2">
            <p className="text-sm text-[var(--text-secondary)]">
              Snap or upload your grocery receipt. Matched items will update store catalog
              prices and learn receipt abbreviations automatically.
            </p>

            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-6 text-center hover:border-emerald-500">
              <Camera className="h-8 w-8 text-emerald-600" />
              <span className="text-sm font-semibold">
                {scanning ? "Analyzing receipt..." : "Upload or Take Receipt Photo"}
              </span>
              <input
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>

            {aiStatus?.isMock && (
              <button
                type="button"
                onClick={() => runScan([])}
                disabled={scanning}
                data-testid="mock-scan-receipt-btn"
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-50 py-2.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-200"
              >
                <Sparkles className="h-4 w-4" />
                {scanning ? "Scanning..." : "Run Sample Woodman's Receipt (Mock AI)"}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {usedMock && (
              <div className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                Mock AI Mode active — review extracted Woodman&apos;s receipt lines below before saving.
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Trip Date
                </label>
                <input
                  type="date"
                  value={tripDate}
                  onChange={(e) => setTripDate(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label
                  htmlFor="receipt-actual-total"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Actual Receipt Total ($)
                </label>
                <NumericInput
                  id="receipt-actual-total"
                  mode="decimal"
                  min={0}
                  formatDecimals={2}
                  value={actualTotalDollars}
                  onValueChange={setActualTotalDollars}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm font-bold tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Review & Confirm Line Items ({lines.length})
              </div>
              {lines.map((line, idx) => {
                const selectedOpt = catalogOptions.find(
                  (o) => o.storeItemId === line.matchedStoreItemId
                );
                const pkg = selectedOpt
                  ? {
                      packageQty: selectedOpt.packageQty,
                      packageUnit: selectedOpt.packageUnit,
                    }
                  : line.createCatalogItem
                    ? {
                        packageQty: 1,
                        packageUnit: defaultPackageUnitForBasis(line.pricingBasis),
                      }
                    : null;
                const normalized = normalizeReceiptPriceForCatalog(
                  {
                    pricingBasis: line.pricingBasis,
                    quantity: line.quantity,
                    priceCents: line.priceCents,
                    unitPriceCents: line.unitPriceCents,
                    weight: line.weight,
                  },
                  pkg
                );
                const rateUnit = line.pricingBasis === "per_oz" ? "oz" : "lb";

                return (
                  <div
                    key={`${line.rawLabel}-${idx}`}
                    className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-xs font-bold">
                          {line.rawLabel}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              line.matchConfidence === "exact_alias"
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                : line.matchConfidence === "none"
                                  ? "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                  : "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300"
                            }`}
                          >
                            {line.matchConfidence === "exact_alias"
                              ? "Learned Alias Match"
                              : line.matchConfidence === "none"
                                ? "Unmatched"
                                : "Fuzzy Match"}
                          </span>
                          {line.pricingBasis !== "unit" && (
                            <span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                              {line.pricingBasis === "per_lb" ? "Per lb" : "Per oz"}
                            </span>
                          )}
                          {!line.matchedStoreItemId && line.suggestedShoppingListItem && (
                            <span className="inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                              Matches manual list item
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-sm font-bold tabular-nums">
                          {formatCents(line.priceCents)}
                        </div>
                        {line.pricingBasis !== "unit" &&
                          normalized.effectiveWeight !== null &&
                          normalized.effectiveUnitPriceCents !== null && (
                            <div className="text-[10px] text-[var(--text-secondary)] tabular-nums">
                              {formatQty(normalized.effectiveWeight)} {rateUnit} @{" "}
                              {formatCents(normalized.effectiveUnitPriceCents)}/{rateUnit}
                            </div>
                          )}
                      </div>
                    </div>

                    <select
                      value={line.matchedStoreItemId ?? ""}
                      onChange={(e) => {
                        const val = e.target.value || null;
                        const opt = catalogOptions.find((o) => o.storeItemId === val);
                        updateLine(idx, (row) => {
                          const nextNorm = normalizeReceiptPriceForCatalog(
                            {
                              pricingBasis: row.pricingBasis,
                              quantity: row.quantity,
                              priceCents: row.priceCents,
                              unitPriceCents: row.unitPriceCents,
                              weight: row.weight,
                            },
                            opt
                              ? {
                                  packageQty: opt.packageQty,
                                  packageUnit: opt.packageUnit,
                                }
                              : null
                          );
                          return {
                            ...row,
                            matchedStoreItemId: val,
                            matchedProductName: opt?.productName ?? null,
                            matchedPackageLabel: opt?.packageLabel ?? null,
                            matchedPackageQty: opt?.packageQty ?? null,
                            matchedPackageUnit: opt?.packageUnit ?? null,
                            currentPriceCents: opt?.priceCents ?? null,
                            updateCatalogPrice: Boolean(val) && !nextNorm.warning,
                            learnAlias: Boolean(val),
                          };
                        });
                      }}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                    >
                      <option value="">— Do not link to store catalog —</option>
                      {catalogOptions.map((opt) => (
                        <option key={opt.storeItemId} value={opt.storeItemId}>
                          {opt.productName} ({opt.packageLabel} ·{" "}
                          {formatCents(opt.priceCents)})
                        </option>
                      ))}
                    </select>

                    {/* Compact inline pricing basis / weight / rate editor */}
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 text-[11px]">
                      <div>
                        <label className="mb-0.5 block text-[10px] text-[var(--text-secondary)]">
                          Pricing
                        </label>
                        <select
                          aria-label={`Pricing basis for ${line.rawLabel}`}
                          value={line.pricingBasis}
                          onChange={(e) => {
                            const nextBasis = e.target.value as ReceiptPricingBasis;
                            updateLine(idx, (row) => {
                              const nextWeight = nextBasis === "unit" ? null : row.weight;
                              let nextUnitPriceCents: number | null = row.unitPriceCents;
                              if (nextBasis === "unit") {
                                nextUnitPriceCents =
                                  row.quantity > 1
                                    ? Math.round(row.priceCents / row.quantity)
                                    : row.priceCents;
                              } else if (row.pricingBasis === "unit") {
                                nextUnitPriceCents =
                                  nextWeight !== null && nextWeight > 0
                                    ? Math.round(row.priceCents / nextWeight)
                                    : null;
                              }

                              const rowPkg = getCatalogPackage(row, catalogOptions);
                              const nextNorm = normalizeReceiptPriceForCatalog(
                                {
                                  pricingBasis: nextBasis,
                                  quantity: row.quantity,
                                  priceCents: row.priceCents,
                                  unitPriceCents: nextUnitPriceCents,
                                  weight: nextWeight,
                                },
                                rowPkg
                              );

                                const isDefaultPkgLabel =
                                row.newPackageLabel === "1 item" ||
                                row.newPackageLabel === "1 lb" ||
                                row.newPackageLabel === "1 oz";

                              return {
                                ...row,
                                pricingBasis: nextBasis,
                                weight: nextWeight,
                                weightInput: nextWeight !== null ? String(nextWeight) : "",
                                unitPriceCents: nextUnitPriceCents,
                                unitPriceInput:
                                  nextUnitPriceCents !== null
                                    ? (nextUnitPriceCents / 100).toFixed(2)
                                    : "",
                                newPackageLabel: isDefaultPkgLabel
                                  ? defaultPackageLabelForBasis(nextBasis)
                                  : row.newPackageLabel,
                                updateCatalogPrice:
                                  Boolean(row.matchedStoreItemId) && !nextNorm.warning,
                              };
                            });
                          }}
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                        >
                          <option value="unit">Flat / Unit</option>
                          <option value="per_lb">Per lb</option>
                          <option value="per_oz">Per oz</option>
                        </select>
                      </div>

                      {line.pricingBasis === "unit" ? (
                        <>
                          <div>
                            <label className="mb-0.5 block text-[10px] text-[var(--text-secondary)]">
                              Qty
                            </label>
                            <NumericInput
                              mode="decimal"
                              min={0.01}
                              aria-label={`Quantity for ${line.rawLabel}`}
                              value={line.quantityInput}
                              onValueChange={(raw) => {
                                const parsed = parseNumericDraft(raw, {
                                  mode: "decimal",
                                  min: 0.01,
                                });
                                updateLine(idx, (row) => {
                                  const nextQty =
                                    parsed.valid && parsed.value !== null
                                      ? parsed.value
                                      : row.quantity;
                                  const nextUnitPriceCents =
                                    nextQty > 1
                                      ? Math.round(row.priceCents / nextQty)
                                      : row.priceCents;
                                  return {
                                    ...row,
                                    quantityInput: raw,
                                    quantity: nextQty,
                                    unitPriceCents: nextUnitPriceCents,
                                    unitPriceInput: (nextUnitPriceCents / 100).toFixed(2),
                                  };
                                });
                              }}
                              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] text-[var(--text-secondary)]">
                              Total ($)
                            </label>
                            <NumericInput
                              mode="decimal"
                              min={0}
                              formatDecimals={2}
                              aria-label={`Total price for ${line.rawLabel}`}
                              value={line.totalPriceInput}
                              onValueChange={(raw) => {
                                const parsed = parseDollarsToCents(raw);
                                updateLine(idx, (row) => {
                                  const nextPriceCents =
                                    parsed.valid && parsed.cents !== null
                                      ? parsed.cents
                                      : row.priceCents;
                                  const nextUnitPriceCents =
                                    row.quantity > 1
                                      ? Math.round(nextPriceCents / row.quantity)
                                      : nextPriceCents;
                                  return {
                                    ...row,
                                    totalPriceInput: raw,
                                    priceCents: nextPriceCents,
                                    unitPriceCents: nextUnitPriceCents,
                                    unitPriceInput: (nextUnitPriceCents / 100).toFixed(2),
                                  };
                                });
                              }}
                              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs tabular-nums"
                            />
                          </div>
                        </>
                      ) : (
                        <>
                          <div>
                            <label className="mb-0.5 block text-[10px] text-[var(--text-secondary)]">
                              Weight ({rateUnit})
                            </label>
                            <NumericInput
                              mode="decimal"
                              min={0.01}
                              allowEmpty
                              placeholder="0.00"
                              aria-label={`Weight (${rateUnit}) for ${line.rawLabel}`}
                              value={line.weightInput}
                              onValueChange={(raw) => {
                                const parsed = parseNumericDraft(raw, {
                                  mode: "decimal",
                                  min: 0.01,
                                });
                                updateLine(idx, (row) => {
                                  const nextWeight =
                                    parsed.valid && parsed.value !== null
                                      ? parsed.value
                                      : null;
                                  const nextPriceCents =
                                    nextWeight !== null && row.unitPriceCents !== null
                                      ? Math.round(nextWeight * row.unitPriceCents)
                                      : row.priceCents;
                                  return {
                                    ...row,
                                    weightInput: raw,
                                    weight: nextWeight,
                                    priceCents: nextPriceCents,
                                    totalPriceInput:
                                      nextWeight !== null && row.unitPriceCents !== null
                                        ? (nextPriceCents / 100).toFixed(2)
                                        : row.totalPriceInput,
                                  };
                                });
                              }}
                              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] text-[var(--text-secondary)]">
                              Rate ($/{rateUnit})
                            </label>
                            <NumericInput
                              mode="decimal"
                              min={0}
                              allowEmpty
                              formatDecimals={2}
                              placeholder="0.00"
                              aria-label={`Rate ($/${rateUnit}) for ${line.rawLabel}`}
                              value={line.unitPriceInput}
                              onValueChange={(raw) => {
                                const parsed = parseDollarsToCents(raw);
                                updateLine(idx, (row) => {
                                  const nextUnitPriceCents =
                                    parsed.valid && parsed.cents !== null
                                      ? parsed.cents
                                      : null;
                                  const nextPriceCents =
                                    nextUnitPriceCents !== null &&
                                    row.weight !== null &&
                                    row.weight > 0
                                      ? Math.round(row.weight * nextUnitPriceCents)
                                      : row.priceCents;
                                  return {
                                    ...row,
                                    unitPriceInput: raw,
                                    unitPriceCents: nextUnitPriceCents,
                                    priceCents: nextPriceCents,
                                    totalPriceInput:
                                      nextUnitPriceCents !== null &&
                                      row.weight !== null &&
                                      row.weight > 0
                                        ? (nextPriceCents / 100).toFixed(2)
                                        : row.totalPriceInput,
                                  };
                                });
                              }}
                              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] text-[var(--text-secondary)]">
                              Total ($)
                            </label>
                            <NumericInput
                              mode="decimal"
                              min={0}
                              formatDecimals={2}
                              aria-label={`Total price for ${line.rawLabel}`}
                              value={line.totalPriceInput}
                              onValueChange={(raw) => {
                                const parsed = parseDollarsToCents(raw);
                                updateLine(idx, (row) => {
                                  const nextPriceCents =
                                    parsed.valid && parsed.cents !== null
                                      ? parsed.cents
                                      : row.priceCents;
                                  const nextUnitPriceCents =
                                    row.weight !== null && row.weight > 0
                                      ? Math.round(nextPriceCents / row.weight)
                                      : row.unitPriceCents;
                                  return {
                                    ...row,
                                    totalPriceInput: raw,
                                    priceCents: nextPriceCents,
                                    unitPriceCents: nextUnitPriceCents,
                                    unitPriceInput:
                                      row.weight !== null &&
                                      row.weight > 0 &&
                                      nextUnitPriceCents !== null
                                        ? (nextUnitPriceCents / 100).toFixed(2)
                                        : row.unitPriceInput,
                                  };
                                });
                              }}
                              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs tabular-nums"
                            />
                          </div>
                        </>
                      )}
                    </div>

                    {(selectedOpt || line.createCatalogItem) && normalized.warning && (
                      <div className="flex items-start gap-1.5 rounded-xl bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{normalized.warning}</span>
                      </div>
                    )}

                    {selectedOpt && (
                      <div className="space-y-1 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            className={`flex items-center gap-1.5 ${
                              normalized.warning ? "opacity-50" : ""
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={Boolean(normalized.warning)}
                              checked={line.updateCatalogPrice && !normalized.warning}
                              onChange={(e) =>
                                updateLine(idx, (row) => ({
                                  ...row,
                                  updateCatalogPrice: e.target.checked,
                                }))
                              }
                            />
                            <span>
                              {normalized.wasConverted ? (
                                <>
                                  Update {selectedOpt.packageLabel} (
                                  {formatCents(selectedOpt.priceCents)} →{" "}
                                  <strong>{formatCents(normalized.catalogPriceCents)}</strong>)
                                </>
                              ) : line.pricingBasis === "unit" && line.quantity > 1 ? (
                                <>
                                  Update price ({formatCents(selectedOpt.priceCents)} →{" "}
                                  <strong>{formatCents(normalized.catalogPriceCents)} ea</strong>)
                                </>
                              ) : (
                                <>
                                  Update price ({formatCents(selectedOpt.priceCents)} →{" "}
                                  <strong>{formatCents(normalized.catalogPriceCents)}</strong>)
                                </>
                              )}
                            </span>
                          </label>

                          <label className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                            <input
                              type="checkbox"
                              checked={line.learnAlias}
                              onChange={(e) =>
                                updateLine(idx, (row) => ({
                                  ...row,
                                  learnAlias: e.target.checked,
                                }))
                              }
                            />
                            <span>Save receipt alias</span>
                          </label>
                        </div>

                        {normalized.wasConverted &&
                          normalized.effectiveUnitPriceCents !== null && (
                            <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                              {normalized.effectiveWeight !== null
                                ? `${formatQty(normalized.effectiveWeight)} ${rateUnit} @ `
                                : ""}
                              {formatCents(normalized.effectiveUnitPriceCents)}/{rateUnit} →{" "}
                              {selectedOpt.packageLabel}
                            </div>
                          )}
                      </div>
                    )}

                    {!selectedOpt && (
                      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2 text-xs">
                        <label className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                          <input
                            type="checkbox"
                            data-testid={`create-catalog-toggle-${idx}`}
                            checked={line.createCatalogItem}
                            onChange={(e) =>
                              updateLine(idx, (row) => ({
                                ...row,
                                createCatalogItem: e.target.checked,
                                newAisleId: row.newAisleId || aisles[0]?.id || "",
                              }))
                            }
                          />
                          <span>
                            + Save to store catalog for future trips (
                            {formatCents(normalized.catalogPriceCents)}
                            {line.pricingBasis === "per_lb"
                              ? "/lb"
                              : line.pricingBasis === "per_oz"
                                ? "/oz"
                                : ""}
                            )
                          </span>
                        </label>

                        {line.createCatalogItem && (
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                            <div>
                              <label className="mb-0.5 block text-[10px] text-[var(--text-secondary)]">
                                Catalog Name
                              </label>
                              <input
                                type="text"
                                data-testid={`create-catalog-name-${idx}`}
                                value={line.newProductName}
                                onChange={(e) =>
                                  updateLine(idx, (row) => ({
                                    ...row,
                                    newProductName: e.target.value,
                                  }))
                                }
                                placeholder="Item name"
                                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                              />
                            </div>
                            <div>
                              <label className="mb-0.5 block text-[10px] text-[var(--text-secondary)]">
                                Aisle
                              </label>
                              <select
                                data-testid={`create-catalog-aisle-${idx}`}
                                value={line.newAisleId}
                                onChange={(e) =>
                                  updateLine(idx, (row) => ({
                                    ...row,
                                    newAisleId: e.target.value,
                                  }))
                                }
                                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                              >
                                {aisles.map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.name}
                                    {a.aisleNumber ? ` (${a.aisleNumber})` : ""}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="mb-0.5 block text-[10px] text-[var(--text-secondary)]">
                                Package Label
                              </label>
                              <input
                                type="text"
                                data-testid={`create-catalog-label-${idx}`}
                                value={line.newPackageLabel}
                                onChange={(e) =>
                                  updateLine(idx, (row) => ({
                                    ...row,
                                    newPackageLabel: e.target.value,
                                  }))
                                }
                                placeholder="1 item"
                                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {shoppingListId && (
              <label className="flex items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={markCompleted}
                  onChange={(e) => setMarkCompleted(e.target.checked)}
                />
                Mark current shopping list as completed
              </label>
            )}

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLines(null)}
                className="flex-1 rounded-xl border border-[var(--border-subtle)] py-2.5 text-sm font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={saving || !totalResult.valid}
                data-testid="confirm-receipt-save"
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {saving ? "Saving..." : "Log Trip & Update"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
