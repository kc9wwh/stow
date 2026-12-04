"use client";

import React, { useState } from "react";
import { Camera, CheckCircle2, Receipt, Sparkles, X } from "lucide-react";
import { fileToImageInput, formatCents } from "@/lib/format";
import { parseDollarsToCents } from "@/lib/numeric-input";
import { useApp } from "@/components/providers/AppProvider";
import { NumericInput } from "@/components/ui/NumericInput";

interface CatalogOption {
  storeItemId: string;
  productName: string;
  packageLabel: string;
  priceCents: number;
}

interface ScannedLine {
  rawLabel: string;
  quantity: number;
  priceCents: number;
  matchedStoreItemId: string | null;
  matchedProductName: string | null;
  currentPriceCents: number | null;
  matchConfidence: "exact_alias" | "high" | "medium" | "none";
  updateCatalogPrice: boolean;
  learnAlias: boolean;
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
  const [markCompleted, setMarkCompleted] = useState(true);
  const [usedMock, setUsedMock] = useState(false);

  if (!open) return null;

  const runScan = async (images: Array<{ base64: string; mimeType: string }>) => {
    setScanning(true);
    try {
      const res = await fetch("/api/ai/scan-receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Receipt scan failed");

      setTripDate(json.result.tripDate);
      setActualTotalDollars((json.result.actualTotalCents / 100).toFixed(2));
      setCatalogOptions(json.catalogOptions ?? []);
      setUsedMock(Boolean(json.aiStatus?.isMock));
      setLines(
        (json.result.lineItems ?? []).map((l: ScannedLine) => ({
          ...l,
          updateCatalogPrice: Boolean(l.matchedStoreItemId),
          learnAlias: Boolean(l.matchedStoreItemId),
        }))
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
          lineItems: lines.map((l) => ({
            storeItemId: l.matchedStoreItemId,
            rawReceiptLabel: l.rawLabel,
            quantity: l.quantity,
            priceCents: l.priceCents,
            updateCatalogPrice: l.updateCatalogPrice && Boolean(l.matchedStoreItemId),
            learnAlias: l.learnAlias && Boolean(l.matchedStoreItemId),
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save trip");

      notify(
        `Trip logged! Updated ${json.updatedPricesCount} catalog prices & learned ${json.learnedAliasesCount} receipt aliases.`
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
                return (
                  <div
                    key={`${line.rawLabel}-${idx}`}
                    className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-xs font-bold">
                          {line.rawLabel}
                        </div>
                        <span
                          className={`inline-block mt-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold ${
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
                      </div>
                      <span className="text-sm font-bold tabular-nums">
                        {formatCents(line.priceCents)}
                      </span>
                    </div>

                    <select
                      value={line.matchedStoreItemId ?? ""}
                      onChange={(e) => {
                        const val = e.target.value || null;
                        const opt = catalogOptions.find((o) => o.storeItemId === val);
                        setLines((prev) =>
                          prev
                            ? prev.map((row, rIdx) =>
                                rIdx === idx
                                  ? {
                                      ...row,
                                      matchedStoreItemId: val,
                                      matchedProductName: opt?.productName ?? null,
                                      currentPriceCents: opt?.priceCents ?? null,
                                      updateCatalogPrice: Boolean(val),
                                      learnAlias: Boolean(val),
                                    }
                                  : row
                              )
                            : prev
                        );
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

                    {selectedOpt && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={line.updateCatalogPrice}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev
                                  ? prev.map((row, rIdx) =>
                                      rIdx === idx
                                        ? { ...row, updateCatalogPrice: e.target.checked }
                                        : row
                                    )
                                  : prev
                              )
                            }
                          />
                          <span>
                            Update price ({formatCents(selectedOpt.priceCents)} →{" "}
                            <strong>{formatCents(line.priceCents)}</strong>)
                          </span>
                        </label>

                        <label className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                          <input
                            type="checkbox"
                            checked={line.learnAlias}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev
                                  ? prev.map((row, rIdx) =>
                                      rIdx === idx
                                        ? { ...row, learnAlias: e.target.checked }
                                        : row
                                    )
                                  : prev
                              )
                            }
                          />
                          <span>Save receipt alias</span>
                        </label>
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
