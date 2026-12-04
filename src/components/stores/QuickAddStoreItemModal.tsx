"use client";

import React, { useEffect, useState } from "react";
import { X, Tag } from "lucide-react";
import { STORE_UNITS } from "@/lib/stores/schema";
import { parseDollarsToCents, parseNumericDraft } from "@/lib/numeric-input";
import { useApp } from "@/components/providers/AppProvider";
import { NumericInput } from "@/components/ui/NumericInput";

interface AisleOption {
  id: string;
  name: string;
  aisleNumber: string | null;
}

export function QuickAddStoreItemModal({
  open,
  storeId,
  initialCanonicalName,
  initialDisplayName,
  onClose,
  onSaved,
}: {
  open: boolean;
  storeId: string;
  initialCanonicalName: string;
  initialDisplayName: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useApp();
  const [aisles, setAisles] = useState<AisleOption[]>([]);
  const [aisleId, setAisleId] = useState("");
  const [productName, setProductName] = useState(initialDisplayName);
  const [packageQty, setPackageQty] = useState("1");
  const [packageUnit, setPackageUnit] = useState<string>("oz");
  const [packageLabel, setPackageLabel] = useState("2 oz jar");
  const [priceDollars, setPriceDollars] = useState("2.99");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProductName(initialDisplayName);
    fetch("/api/stores")
      .then((r) => r.json())
      .then((data) => {
        const list = (data.aisles ?? []) as AisleOption[];
        setAisles(list);
        if (list.length > 0) setAisleId(list[0].id);
      })
      .catch(() => {});
  }, [open, initialDisplayName]);

  if (!open) return null;

  const priceResult = parseDollarsToCents(priceDollars);
  const qtyResult = parseNumericDraft(packageQty, { mode: "decimal", min: 0.01 });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !qtyResult.valid ||
      qtyResult.value === null ||
      !priceResult.valid ||
      priceResult.cents === null
    ) {
      notify("Please enter a valid package quantity and price.", "error");
      return;
    }
    const qty = qtyResult.value;
    const cents = priceResult.cents;

    setSaving(true);
    try {
      const res = await fetch(`/api/stores/${storeId}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          canonicalName: initialCanonicalName,
          displayName: initialDisplayName,
          category: "Pantry",
          aisleId,
          productName: productName.trim() || initialDisplayName,
          packageLabel: packageLabel.trim() || `${qty} ${packageUnit}`,
          packageQty: qty,
          packageUnit,
          priceCents: cents,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to save store item");
      }
      notify(`Added ${initialDisplayName} to store catalog`);
      onSaved();
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save item", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Tag className="h-5 w-5 text-amber-500" />
            <h3 className="text-base font-bold">Price Unlisted Ingredient</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mb-4 text-xs text-[var(--text-secondary)]">
          Add the minimum purchasable package for{" "}
          <strong className="text-[var(--text-primary)]">{initialDisplayName}</strong>{" "}
          at your active store so pricing stays accurate.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              Product Name
            </label>
            <input
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Aisle / Section
              </label>
              <select
                value={aisleId}
                onChange={(e) => setAisleId(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
              >
                {aisles.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.aisleNumber ? `(${a.aisleNumber})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="quick-add-price"
                className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
              >
                Price (USD)
              </label>
              <NumericInput
                id="quick-add-price"
                mode="decimal"
                min={0}
                formatDecimals={2}
                value={priceDollars}
                onValueChange={setPriceDollars}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm tabular-nums"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label
                htmlFor="quick-add-pkg-qty"
                className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
              >
                Pkg Qty
              </label>
              <NumericInput
                id="quick-add-pkg-qty"
                mode="decimal"
                min={0.01}
                value={packageQty}
                onValueChange={setPackageQty}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm tabular-nums"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Unit
              </label>
              <select
                value={packageUnit}
                onChange={(e) => setPackageUnit(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
              >
                {STORE_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Label
              </label>
              <input
                value={packageLabel}
                onChange={(e) => setPackageLabel(e.target.value)}
                placeholder="2 oz jar"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
                required
              />
            </div>
          </div>

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl border border-[var(--border-subtle)] py-2.5 text-sm font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !priceResult.valid || !qtyResult.valid}
              className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save & Recalculate"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
