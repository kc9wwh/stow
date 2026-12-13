"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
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
import {
  applyPendingMutationsToShopData,
  deserializePendingMutations,
  prunePendingMutationsForList,
  serializePendingMutations,
  type PendingShopMutation,
} from "@/lib/shopping/client-sync";
import { useApp } from "@/components/providers/AppProvider";
import { ReceiptScannerModal } from "@/components/shop/ReceiptScannerModal";
import { NumericInput } from "@/components/ui/NumericInput";
import { QuantityStepper } from "@/components/ui/QuantityStepper";
import { parseDollarsToCents, parseNumericDraft } from "@/lib/numeric-input";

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

interface CatalogOption {
  storeItemId: string;
  canonicalIngredientId: string;
  displayName: string;
  canonicalName: string;
  productName: string;
  packageLabel: string;
  priceCents: number;
  aisleId: string;
  aisleName: string;
  aliases: string[];
  receiptAliases: string[];
}

interface ShopResponse {
  shoppingList: {
    id: string;
    mealPlanId: string | null;
    estimatedCheckoutCents: number;
  };
  store: { id: string; name: string; location: string };
  aisles: AisleOption[];
  catalogItems?: CatalogOption[];
  items: ShopItem[];
  serverTimestamp: string;
}

const CACHE_KEY = "stow_shop_cache_v1";
const PENDING_MUTATIONS_KEY = "stow_shop_pending_v1";

export default function ShopPage() {
  const { activeUser, notify } = useApp();
  const [data, setData] = useState<ShopResponse | null>(null);
  const [offlineMode, setOfflineMode] = useState(false);
  const [cartExpanded, setCartExpanded] = useState(false);

  const [newItemName, setNewItemName] = useState("");
  const [newItemAisleId, setNewItemAisleId] = useState("");
  const [addingManual, setAddingManual] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);

  const [editingItem, setEditingItem] = useState<ShopItem | null>(null);
  const [editPriceDollars, setEditPriceDollars] = useState("0.00");
  const [editQty, setEditQty] = useState("1");
  const [editAisleId, setEditAisleId] = useState("");

  const [receiptOpen, setReceiptOpen] = useState(false);

  const inFlightMutationsRef = useRef(0);
  const mutationEpochRef = useRef(0);
  const pendingMutationsRef = useRef<Map<string, PendingShopMutation>>(new Map());
  const flushingPendingRef = useRef(false);

  const persistPendingMutations = useCallback(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      PENDING_MUTATIONS_KEY,
      serializePendingMutations(pendingMutationsRef.current)
    );
  }, []);

  const flushPendingMutations = useCallback(async (): Promise<boolean> => {
    if (flushingPendingRef.current) return false;
    if (pendingMutationsRef.current.size === 0) return true;

    flushingPendingRef.current = true;
    try {
      const queued = Array.from(pendingMutationsRef.current.values()).sort(
        (a, b) => a.queuedAt - b.queuedAt
      );

      for (const mutation of queued) {
        const current = pendingMutationsRef.current.get(mutation.itemId);
        if (!current || current.queuedAt !== mutation.queuedAt) continue;

        try {
          const res =
            mutation.type === "toggle"
              ? await fetch(`/api/shopping-list/items/${mutation.itemId}`, {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    isChecked: mutation.isChecked,
                    checkedByUserId: mutation.checkedByUserId,
                  }),
                })
              : await fetch(`/api/shopping-list/items/${mutation.itemId}`, {
                  method: "DELETE",
                });

          if (res.ok || res.status === 404) {
            const latest = pendingMutationsRef.current.get(mutation.itemId);
            if (latest && latest.queuedAt === mutation.queuedAt) {
              pendingMutationsRef.current.delete(mutation.itemId);
              persistPendingMutations();
            }
          }
        } catch {
          return false;
        }
      }

      return pendingMutationsRef.current.size === 0;
    } finally {
      flushingPendingRef.current = false;
    }
  }, [persistPendingMutations]);

  const loadList = useCallback(
    async (silent = false) => {
      if (silent && inFlightMutationsRef.current > 0) {
        return;
      }

      const flushedAll = await flushPendingMutations();
      const epochBeforeFetch = mutationEpochRef.current;

      try {
        const res = await fetch("/api/shopping-list", { cache: "no-store" });
        if (!res.ok) throw new Error("Network error");
        const json = (await res.json()) as ShopResponse;

        if (mutationEpochRef.current !== epochBeforeFetch) {
          return;
        }

        const pruned = prunePendingMutationsForList(
          pendingMutationsRef.current,
          json.shoppingList.id
        );
        if (pruned.size !== pendingMutationsRef.current.size) {
          pendingMutationsRef.current = pruned;
          persistPendingMutations();
        }

        const reconciled = applyPendingMutationsToShopData(
          json,
          pendingMutationsRef.current
        );
        setData(reconciled);
        setOfflineMode(!flushedAll && pendingMutationsRef.current.size > 0);
        if (typeof window !== "undefined") {
          window.localStorage.setItem(CACHE_KEY, JSON.stringify(reconciled));
        }
      } catch {
        setOfflineMode(true);
        if (!silent && typeof window !== "undefined") {
          const cached = window.localStorage.getItem(CACHE_KEY);
          if (cached) {
            try {
              const parsed = JSON.parse(cached) as ShopResponse;
              setData(
                applyPendingMutationsToShopData(parsed, pendingMutationsRef.current)
              );
            } catch {
              // ignore
            }
          }
        }
      }
    },
    [flushPendingMutations, persistPendingMutations]
  );

  useEffect(() => {
    if (typeof window !== "undefined") {
      pendingMutationsRef.current = deserializePendingMutations(
        window.localStorage.getItem(PENDING_MUTATIONS_KEY)
      );
      const cached = window.localStorage.getItem(CACHE_KEY);
      if (cached) {
        try {
          const parsed = JSON.parse(cached) as ShopResponse;
          setData(
            applyPendingMutationsToShopData(parsed, pendingMutationsRef.current)
          );
        } catch {
          // ignore
        }
      }
    }
    void loadList();

    const handleOnline = () => {
      void loadList(true);
    };
    window.addEventListener("online", handleOnline);

    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadList(true);
      }
    }, 8000);
    return () => {
      clearInterval(interval);
      window.removeEventListener("online", handleOnline);
    };
  }, [loadList]);

  const toggleChecked = async (item: ShopItem) => {
    const nextChecked = !item.isChecked;
    const mutation: PendingShopMutation = {
      type: "toggle",
      itemId: item.id,
      shoppingListId: item.shoppingListId,
      isChecked: nextChecked,
      checkedByUserId: activeUser?.id ?? null,
      queuedAt: Date.now(),
    };

    pendingMutationsRef.current.set(item.id, mutation);
    persistPendingMutations();
    mutationEpochRef.current += 1;
    inFlightMutationsRef.current += 1;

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
      if (res.ok || res.status === 404) {
        const latest = pendingMutationsRef.current.get(item.id);
        if (latest && latest.queuedAt === mutation.queuedAt) {
          pendingMutationsRef.current.delete(item.id);
          persistPendingMutations();
        }
        if (pendingMutationsRef.current.size === 0) {
          setOfflineMode(false);
        }
      } else {
        throw new Error("Failed");
      }
    } catch {
      setOfflineMode(true);
    } finally {
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
    }
  };

  const submitManualAdd = async (payload: {
    displayName: string;
    storeItemId?: string;
    canonicalIngredientId?: string;
    aisleId: string | null;
    packageLabel: string;
    unitPriceCents: number;
  }) => {
    setAddingManual(true);
    setSuggestionsOpen(false);
    mutationEpochRef.current += 1;
    inFlightMutationsRef.current += 1;
    let added = false;
    try {
      const res = await fetch("/api/shopping-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_item",
          source: "manual",
          packagesToBuy: 1,
          ...payload,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { alreadyOnList?: boolean };
        if (json.alreadyOnList) {
          notify(`${payload.displayName} is already on your grocery list`, "info");
        }
        setNewItemName("");
        setNewItemAisleId("");
        added = true;
      }
    } finally {
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
      setAddingManual(false);
    }
    if (added) {
      await loadList();
    }
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemName.trim()) return;
    await submitManualAdd({
      displayName: newItemName.trim(),
      aisleId: newItemAisleId || null,
      packageLabel: "1 item",
      unitPriceCents: 0,
    });
  };

  const handleSelectCatalogSuggestion = async (opt: CatalogOption) => {
    await submitManualAdd({
      storeItemId: opt.storeItemId,
      canonicalIngredientId: opt.canonicalIngredientId,
      displayName: opt.displayName,
      aisleId: newItemAisleId || opt.aisleId,
      packageLabel: opt.packageLabel,
      unitPriceCents: opt.priceCents,
    });
  };

  const handleSyncFromPlan = async () => {
    mutationEpochRef.current += 1;
    inFlightMutationsRef.current += 1;
    let synced = false;
    try {
      await flushPendingMutations();
      const res = await fetch("/api/shopping-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync" }),
      });
      if (res.ok) {
        const json = (await res.json()) as { synced?: boolean; message?: string };
        if (json.synced === false) {
          notify(json.message ?? "No active meal plan found to sync", "info");
        } else {
          notify("Synced plan items (kept manual & checked items)");
        }
        synced = true;
      }
    } finally {
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
    }
    if (synced) {
      await loadList();
    }
  };

  const openEditModal = (item: ShopItem) => {
    setEditingItem(item);
    setEditPriceDollars((item.unitPriceCents / 100).toFixed(2));
    setEditQty(String(item.packagesToBuy));
    setEditAisleId(item.aisleId ?? data?.aisles[0]?.id ?? "");
  };

  const editPriceParsed = parseDollarsToCents(editPriceDollars);
  const editQtyParsed = parseNumericDraft(editQty, { mode: "integer", min: 1 });
  const editFormValid =
    editPriceParsed.valid &&
    editPriceParsed.cents !== null &&
    editQtyParsed.valid &&
    editQtyParsed.value !== null;

  const saveEditItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    if (
      !editPriceParsed.valid ||
      editPriceParsed.cents === null ||
      !editQtyParsed.valid ||
      editQtyParsed.value === null
    ) {
      notify("Please enter a valid unit price and quantity (at least 1).", "error");
      return;
    }
    const cents = editPriceParsed.cents;
    const qty = editQtyParsed.value;

    mutationEpochRef.current += 1;
    inFlightMutationsRef.current += 1;
    let saved = false;
    try {
      const res = await fetch(`/api/shopping-list/items/${editingItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          unitPriceCents: cents,
          packagesToBuy: qty,
          aisleId: editAisleId || null,
          updateCatalog: true,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { catalogUpdated?: boolean };
        notify(json.catalogUpdated ? "Updated item & store catalog" : "Updated item");
        setEditingItem(null);
        saved = true;
      }
    } finally {
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
    }
    if (saved) {
      await loadList();
    }
  };

  const deleteItem = async (item: ShopItem) => {
    const mutation: PendingShopMutation = {
      type: "delete",
      itemId: item.id,
      shoppingListId: item.shoppingListId,
      queuedAt: Date.now(),
    };

    pendingMutationsRef.current.set(item.id, mutation);
    persistPendingMutations();
    mutationEpochRef.current += 1;
    inFlightMutationsRef.current += 1;

    setData((prev) => {
      if (!prev) return prev;
      const nextItems = prev.items.filter((i) => i.id !== item.id);
      const nextTotal = nextItems.reduce((sum, i) => sum + i.lineTotalCents, 0);
      const next = {
        ...prev,
        shoppingList: {
          ...prev.shoppingList,
          estimatedCheckoutCents: nextTotal,
        },
        items: nextItems,
      };
      if (typeof window !== "undefined") {
        window.localStorage.setItem(CACHE_KEY, JSON.stringify(next));
      }
      return next;
    });

    try {
      const res = await fetch(`/api/shopping-list/items/${item.id}`, {
        method: "DELETE",
      });
      if (res.ok || res.status === 404) {
        const latest = pendingMutationsRef.current.get(item.id);
        if (latest && latest.queuedAt === mutation.queuedAt) {
          pendingMutationsRef.current.delete(item.id);
          persistPendingMutations();
        }
        if (res.ok && pendingMutationsRef.current.size === 0) {
          const json = (await res.json()) as { estimatedCheckoutCents?: number };
          if (typeof json?.estimatedCheckoutCents === "number") {
            const serverTotal = json.estimatedCheckoutCents;
            setData((prev) => {
              if (!prev) return prev;
              const next = {
                ...prev,
                shoppingList: {
                  ...prev.shoppingList,
                  estimatedCheckoutCents: serverTotal,
                },
              };
              if (typeof window !== "undefined") {
                window.localStorage.setItem(CACHE_KEY, JSON.stringify(next));
              }
              return next;
            });
          }
        }
        if (pendingMutationsRef.current.size === 0) {
          setOfflineMode(false);
        }
      } else {
        throw new Error("Failed");
      }
    } catch {
      setOfflineMode(true);
    } finally {
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
    }
  };

  const items = data?.items ?? [];
  const unchecked = items.filter((i) => !i.isChecked);
  const checked = items.filter((i) => i.isChecked);

  const trimmedQuery = newItemName.trim().toLowerCase();
  const catalogSuggestions =
    trimmedQuery.length >= 1 && data?.catalogItems
      ? data.catalogItems
          .map((opt) => {
            const primaryFields = [
              opt.displayName.toLowerCase(),
              opt.canonicalName.toLowerCase(),
              opt.productName.toLowerCase(),
            ];
            const secondaryFields = [
              ...opt.aliases.map((a) => a.toLowerCase()),
              ...opt.receiptAliases.map((a) => a.toLowerCase()),
            ];

            let rank = -1;
            if (primaryFields.some((f) => f === trimmedQuery)) {
              rank = 3;
            } else if (primaryFields.some((f) => f.startsWith(trimmedQuery))) {
              rank = 2;
            } else if (
              primaryFields.some((f) => f.includes(trimmedQuery)) ||
              secondaryFields.some((f) => f.startsWith(trimmedQuery))
            ) {
              rank = 1;
            } else if (secondaryFields.some((f) => f.includes(trimmedQuery))) {
              rank = 0;
            }

            return { opt, rank };
          })
          .filter((entry) => entry.rank >= 0)
          .sort(
            (a, b) =>
              b.rank - a.rank || a.opt.displayName.localeCompare(b.opt.displayName)
          )
          .slice(0, 6)
          .map((entry) => entry.opt)
      : [];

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
        <form onSubmit={handleAddManual} className="relative mt-3 flex gap-2">
          <input
            value={newItemName}
            onChange={(e) => {
              setNewItemName(e.target.value);
              setSuggestionsOpen(true);
            }}
            onFocus={() => setSuggestionsOpen(true)}
            onBlur={() => setSuggestionsOpen(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setSuggestionsOpen(false);
              }
            }}
            placeholder="Quick add item (e.g., Paper towels)..."
            className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
          />
          <select
            value={newItemAisleId}
            onChange={(e) => setNewItemAisleId(e.target.value)}
            aria-label="Select aisle"
            className="max-w-[125px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-2 text-xs"
          >
            <option value="">Auto aisle</option>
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

          {suggestionsOpen && catalogSuggestions.length > 0 && (
            <div
              role="listbox"
              aria-label="Store catalog suggestions"
              className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 shadow-xl"
            >
              {catalogSuggestions.map((opt) => (
                <button
                  key={opt.storeItemId}
                  type="button"
                  data-testid="shop-catalog-suggestion"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleSelectCatalogSuggestion(opt)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-[var(--bg-subtle)]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[var(--text-primary)]">
                      {opt.displayName}
                    </div>
                    <div className="truncate text-[11px] text-[var(--text-secondary)]">
                      {opt.packageLabel} · {opt.aisleName}
                    </div>
                  </div>
                  <span className="shrink-0 font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                    {formatCents(opt.priceCents)}
                  </span>
                </button>
              ))}
            </div>
          )}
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
                    {item.isUnpriced ? (
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        className="rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800 hover:bg-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:hover:bg-amber-900/70"
                      >
                        Unpriced
                      </button>
                    ) : (
                      <span className="text-sm font-bold tabular-nums">
                        {formatCents(item.lineTotalCents)}
                      </span>
                    )}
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
                      onClick={() => deleteItem(item)}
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
                    {item.isUnpriced ? "Unpriced" : formatCents(item.lineTotalCents)}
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
              {editingItem.storeItemId ? (
                <>
                  Updating price or aisle for <strong>{editingItem.displayName}</strong> also
                  updates your active store catalog for future weeks.
                </>
              ) : (
                <>
                  Enter a price above $0.00 for <strong>{editingItem.displayName}</strong> to
                  save it to your active store catalog for future weeks.
                </>
              )}
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="shop-edit-price"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Unit Price ($)
                </label>
                <NumericInput
                  id="shop-edit-price"
                  mode="decimal"
                  min={0}
                  formatDecimals={2}
                  value={editPriceDollars}
                  onValueChange={setEditPriceDollars}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label
                  htmlFor="shop-edit-qty"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Packages
                </label>
                <QuantityStepper
                  id="shop-edit-qty"
                  value={editQty}
                  onValueChange={setEditQty}
                  min={1}
                  ariaLabel="Packages"
                  data-testid="shop-edit-qty"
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
                disabled={!editFormValid}
                className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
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
          onSaved={() => void loadList()}
        />
      )}
    </div>
  );
}
