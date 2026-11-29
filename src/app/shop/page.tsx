"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { formatCents } from "@/lib/format";
import { useApp } from "@/components/providers/AppProvider";
import { ReceiptScannerModal } from "@/components/shop/ReceiptScannerModal";

interface ShopItem {
  id: string;
  shoppingListId: string;
  canonicalIngredientId: string | null;
  storeItemId: string | null;
  aisleId: string | null;
  aisleName: string;
  aisleNumber: string | null;
  aisleSortOrder: number;
  displayName: string;
  requiredQtySummary: string;
  packagesToBuy: number;
  packageLabel: string;
  unitPriceCents: number;
  lineTotalCents: number;
  source: "meal_plan" | "pantry_low" | "manual";
  isUnpriced: boolean;
  isChecked: boolean;
}

interface AisleOption {
  id: string;
  name: string;
  aisleNumber: string | null;
  sortOrder: number;
}

interface ShopResponse {
  shoppingList: {
    id: string;
    mealPlanId: string | null;
    estimatedCheckoutCents: number;
  };
  store: { id: string; name: string; location: string };
  aisles: AisleOption[];
  items: ShopItem[];
  serverTimestamp: string;
}

const CACHE_KEY = "stow_shop_cache_v1";

export default function ShopPage() {
  const { activeUser, notify } = useApp();
  const [data, setData] = useState<ShopResponse | null>(null);
  const [offlineMode, setOfflineMode] = useState(false);
  const [cartExpanded, setCartExpanded] = useState(false);

  const [newItemName, setNewItemName] = useState("");
  const [newItemAisleId, setNewItemAisleId] = useState("");
  const [addingManual, setAddingManual] = useState(false);

  const [editingItem, setEditingItem] = useState<ShopItem | null>(null);
  const [editPriceDollars, setEditPriceDollars] = useState("0.00");
  const [editQty, setEditQty] = useState("1");
  const [editAisleId, setEditAisleId] = useState("");

  const [receiptOpen, setReceiptOpen] = useState(false);

  const loadList = useCallback(async (silent = false) => {
    try {
      const res = await fetch("/api/shopping-list", { cache: "no-store" });
      if (!res.ok) throw new Error("Network error");
      const json = (await res.json()) as ShopResponse;
      setData(json);
      setOfflineMode(false);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(CACHE_KEY, JSON.stringify(json));
      }
      if (json.aisles.length > 0 && !newItemAisleId) {
        setNewItemAisleId(json.aisles[0].id);
      }
    } catch {
      setOfflineMode(true);
      if (!silent && typeof window !== "undefined") {
        const cached = window.localStorage.getItem(CACHE_KEY);
        if (cached) {
          try {
            setData(JSON.parse(cached) as ShopResponse);
          } catch {
            // ignore
          }
        }
      }
    }
  }, [newItemAisleId]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const cached = window.localStorage.getItem(CACHE_KEY);
      if (cached) {
        try {
          setData(JSON.parse(cached) as ShopResponse);
        } catch {
          // ignore
        }
      }
    }
    loadList();

    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        loadList(true);
      }
    }, 8000);
    return () => clearInterval(interval);
  }, [loadList]);

  const toggleChecked = async (item: ShopItem) => {
    const nextChecked = !item.isChecked;
    // Optimistic update + local cache
    setData((prev) => {
      if (!prev) return prev;
      const next = {
        ...prev,
        items: prev.items.map((i) =>
          i.id === item.id ? { ...i, isChecked: nextChecked } : i
        ),
      };
      if (typeof window !== "undefined") {
        window.localStorage.setItem(CACHE_KEY, JSON.stringify(next));
      }
      return next;
    });

    try {
      const res = await fetch(`/api/shopping-list/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isChecked: nextChecked,
          checkedByUserId: activeUser?.id ?? null,
        }),
      });
      if (!res.ok) throw new Error("Failed");
      setOfflineMode(false);
    } catch {
      setOfflineMode(true);
    }
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemName.trim()) return;
    setAddingManual(true);
    try {
      const res = await fetch("/api/shopping-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_item",
          source: "manual",
          displayName: newItemName.trim(),
          aisleId: newItemAisleId || null,
          packagesToBuy: 1,
          packageLabel: "1 item",
          unitPriceCents: 0,
        }),
      });
      if (res.ok) {
        setNewItemName("");
        await loadList();
      }
    } finally {
      setAddingManual(false);
    }
  };

  const handleSyncFromPlan = async () => {
    if (!data?.shoppingList.mealPlanId) {
      await loadList();
      return;
    }
    const res = await fetch("/api/shopping-list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "sync",
        mealPlanId: data.shoppingList.mealPlanId,
      }),
    });
    if (res.ok) {
      notify("Synced plan items (kept manual & checked items)");
      await loadList();
    }
  };

  const openEditModal = (item: ShopItem) => {
    setEditingItem(item);
    setEditPriceDollars((item.unitPriceCents / 100).toFixed(2));
    setEditQty(String(item.packagesToBuy));
    setEditAisleId(item.aisleId ?? data?.aisles[0]?.id ?? "");
  };

  const saveEditItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    const cents = Math.round(Number(editPriceDollars) * 100);
    const qty = Math.max(1, Math.round(Number(editQty) || 1));

    const res = await fetch(`/api/shopping-list/items/${editingItem.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        unitPriceCents: Number.isFinite(cents) && cents >= 0 ? cents : 0,
        packagesToBuy: qty,
        aisleId: editAisleId || null,
        updateCatalog: true,
      }),
    });
    if (res.ok) {
      notify("Updated item & store catalog");
      setEditingItem(null);
      await loadList();
    }
  };

  const deleteItem = async (id: string) => {
    await fetch(`/api/shopping-list/items/${id}`, { method: "DELETE" });
    await loadList();
  };

  const items = data?.items ?? [];
  const unchecked = items.filter((i) => !i.isChecked);
  const checked = items.filter((i) => i.isChecked);

  // Group unchecked by aisle (already sorted by aisleSortOrder)
  const aisleGroups: Array<{
    aisleKey: string;
    aisleName: string;
    aisleNumber: string | null;
    items: ShopItem[];
  }> = [];

  for (const item of unchecked) {
    const key = item.aisleId ?? "unassigned";
    const last = aisleGroups[aisleGroups.length - 1];
    if (last && last.aisleKey === key) {
      last.items.push(item);
    } else {
      aisleGroups.push({
        aisleKey: key,
        aisleName: item.aisleName,
        aisleNumber: item.aisleNumber,
        items: [item],
      });
    }
  }

  return (
    <div className="space-y-4">
      {/* Top In-Store Summary Bar */}
      <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
              <span>{data?.store.name ?? "Active Store"}</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  offlineMode
                    ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200"
                    : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                }`}
              >
                {offlineMode ? (
                  <>
                    <WifiOff className="h-3 w-3" /> Offline Cache
                  </>
                ) : (
                  <>
                    <Wifi className="h-3 w-3" /> Live Sync
                  </>
                )}
              </span>
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-extrabold tabular-nums">
                {formatCents(data?.shoppingList.estimatedCheckoutCents ?? 0)}
              </span>
              <span className="text-xs text-[var(--text-secondary)] tabular-nums">
                {checked.length}/{items.length} in cart
              </span>
            </div>
          </div>

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={handleSyncFromPlan}
              title="Sync changes from meal plan"
              className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-2 text-xs font-semibold hover:border-emerald-500/40"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync
            </button>
            <button
              type="button"
              onClick={() => setReceiptOpen(true)}
              className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700"
            >
              <Receipt className="h-3.5 w-3.5" />
              Scan Receipt
            </button>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all duration-300"
            style={{
              width: `${items.length > 0 ? Math.round((checked.length / items.length) * 100) : 0}%`,
            }}
          />
        </div>

        {/* Add Manual Item */}
        <form onSubmit={handleAddManual} className="mt-3 flex gap-2">
          <input
            value={newItemName}
            onChange={(e) => setNewItemName(e.target.value)}
            placeholder="Quick add item (e.g., Paper towels)..."
            className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
          />
          <select
            value={newItemAisleId}
            onChange={(e) => setNewItemAisleId(e.target.value)}
            aria-label="Select aisle"
            className="max-w-[125px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-2 text-xs"
          >
            {data?.aisles.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={addingManual || !newItemName.trim()}
            aria-label="Add manual item"
            className="rounded-xl bg-slate-900 px-3 py-2 text-white disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900"
          >
            <Plus className="h-4 w-4" />
          </button>
        </form>
      </section>

      {/* Empty State */}
      {items.length === 0 && (
        <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center text-sm text-[var(--text-secondary)]">
          Your shopping list is empty. Sync from the <strong>Plan</strong> tab or add items above.
        </div>
      )}

      {/* Walking-Path Aisle Groups */}
      <div className="space-y-3">
        {aisleGroups.map((group) => (
          <section
            key={group.aisleKey}
            className="overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xs"
          >
            <div className="flex items-center justify-between bg-[var(--bg-subtle)] px-3.5 py-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                {group.aisleName}
              </span>
              {group.aisleNumber && (
                <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  {group.aisleNumber}
                </span>
              )}
            </div>

            <div className="divide-y divide-[var(--border-subtle)]">
              {group.items.map((item) => (
                <div
                  key={item.id}
                  className="flex min-h-[60px] items-center gap-3 px-3.5 py-2.5"
                >
                  <button
                    type="button"
                    onClick={() => toggleChecked(item)}
                    aria-label={`Check ${item.displayName}`}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-emerald-600/60 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold">
                        {item.displayName}
                      </span>
                      {item.source === "manual" && (
                        <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          Manual
                        </span>
                      )}
                      {item.source === "pantry_low" && (
                        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                          Low
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {item.packagesToBuy} × {item.packageLabel}
                      {item.requiredQtySummary ? ` · ${item.requiredQtySummary}` : ""}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-sm font-bold tabular-nums ${
                        item.isUnpriced ? "text-amber-600 dark:text-amber-400" : ""
                      }`}
                    >
                      {item.isUnpriced ? "Unpriced" : formatCents(item.lineTotalCents)}
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      aria-label={`Edit ${item.displayName}`}
                      className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteItem(item.id)}
                      aria-label={`Delete ${item.displayName}`}
                      className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>

      {/* Collapsible In Cart Section */}
      {checked.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <button
            type="button"
            onClick={() => setCartExpanded((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-bold text-[var(--text-secondary)]"
          >
            <span>In Cart ({checked.length})</span>
            {cartExpanded ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>

          {cartExpanded && (
            <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {checked.map((item) => (
                <div
                  key={item.id}
                  className="flex min-h-[52px] items-center gap-3 px-3.5 py-2 opacity-70"
                >
                  <button
                    type="button"
                    onClick={() => toggleChecked(item)}
                    aria-label={`Uncheck ${item.displayName}`}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white"
                  >
                    <Check className="h-4 w-4" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium line-through">
                      {item.displayName}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {item.packagesToBuy} × {item.packageLabel}
                    </div>
                  </div>
                  <span className="text-sm font-semibold tabular-nums">
                    {formatCents(item.lineTotalCents)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Inline In-Aisle Edit Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <form
            onSubmit={saveEditItem}
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Edit In-Aisle Details</h3>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="rounded-full p-1 hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Updating price or aisle for <strong>{editingItem.displayName}</strong> also
              updates your active store catalog for future weeks.
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Unit Price ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editPriceDollars}
                  onChange={(e) => setEditPriceDollars(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Packages
                </label>
                <input
                  type="number"
                  min="1"
                  value={editQty}
                  onChange={(e) => setEditQty(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Store Aisle
              </label>
              <select
                value={editAisleId}
                onChange={(e) => setEditAisleId(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
              >
                {data?.aisles.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.aisleNumber ? `(${a.aisleNumber})` : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="flex-1 rounded-xl border border-[var(--border-subtle)] py-2.5 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white"
              >
                Save Update
              </button>
            </div>
          </form>
        </div>
      )}

      {data && (
        <ReceiptScannerModal
          open={receiptOpen}
          shoppingListId={data.shoppingList.id}
          estimatedTotalCents={data.shoppingList.estimatedCheckoutCents}
          onClose={() => setReceiptOpen(false)}
          onSaved={loadList}
        />
      )}
    </div>
  );
}
