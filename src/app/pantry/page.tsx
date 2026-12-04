"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Plus, Search, ShoppingCart, Sparkles, X } from "lucide-react";
import { useApp } from "@/components/providers/AppProvider";
import { PantryScannerModal } from "@/components/pantry/PantryScannerModal";

type PantryStatus = "in_stock" | "running_low" | "out_of_stock";
type PantryLocation = "pantry" | "fridge" | "freezer" | "spice_rack" | "other";

interface PantryItemRow {
  id: string;
  canonicalIngredientId: string;
  canonicalName: string;
  displayName: string;
  category: string;
  status: PantryStatus;
  location: PantryLocation;
}

const LOCATIONS: Array<{ id: "all" | PantryLocation; label: string }> = [
  { id: "all", label: "All" },
  { id: "spice_rack", label: "Spice Rack" },
  { id: "pantry", label: "Pantry" },
  { id: "fridge", label: "Fridge" },
  { id: "freezer", label: "Freezer" },
];

const LOCATION_LABELS: Record<PantryLocation, string> = {
  pantry: "Pantry",
  spice_rack: "Spice Rack",
  fridge: "Fridge",
  freezer: "Freezer",
  other: "Other",
};

export default function PantryPage() {
  const { activeUser, notify } = useApp();
  const [items, setItems] = useState<PantryItemRow[]>([]);
  const [query, setQuery] = useState("");
  const [locFilter, setLocFilter] = useState<"all" | PantryLocation>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | PantryStatus>("all");

  const [newLocation, setNewLocation] = useState<PantryLocation>("pantry");
  const [addingItem, setAddingItem] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [addingToShopIds, setAddingToShopIds] = useState<Record<string, boolean>>({});
  const inFlightAddIdsRef = useRef<Set<string>>(new Set());

  const loadPantry = useCallback(async () => {
    const res = await fetch("/api/pantry", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setItems(json.items ?? []);
    }
  }, []);

  useEffect(() => {
    loadPantry();
  }, [loadPantry]);

  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLowerCase().replace(/\s+/g, " ");

  const filtered = items.filter((item) => {
    if (locFilter !== "all" && item.location !== locFilter) return false;
    if (statusFilter !== "all" && item.status !== statusFilter) return false;
    if (
      normalizedQuery &&
      !item.displayName.toLowerCase().includes(normalizedQuery) &&
      !item.canonicalName.toLowerCase().includes(normalizedQuery)
    ) {
      return false;
    }
    return true;
  });

  const exactMatchShown =
    normalizedQuery.length > 0 &&
    filtered.some(
      (item) =>
        item.displayName.trim().toLowerCase() === normalizedQuery ||
        item.canonicalName.trim().toLowerCase() === normalizedQuery
    );

  const canAddFromBar = normalizedQuery.length > 0 && !exactMatchShown && !addingItem;

  const submitQuickAdd = async () => {
    if (!canAddFromBar) return;
    setAddingItem(true);
    try {
      const res = await fetch("/api/pantry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedQuery,
          status: "in_stock",
          location: newLocation,
          userId: activeUser?.id,
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Failed to add pantry item");
      }
      setQuery("");
      if (locFilter !== "all" && locFilter !== newLocation) {
        setLocFilter("all");
      }
      if (statusFilter !== "all" && statusFilter !== "in_stock") {
        setStatusFilter("all");
      }
      notify(`Added "${trimmedQuery}" to ${LOCATION_LABELS[newLocation]} as In Stock`);
      await loadPantry();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to add pantry item",
        "error"
      );
    } finally {
      setAddingItem(false);
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitQuickAdd();
  };

  const handleSetStatus = async (item: PantryItemRow, nextStatus: PantryStatus) => {
    setItems((prev) =>
      prev.map((i) => (i.id === item.id ? { ...i, status: nextStatus } : i))
    );
    const res = await fetch(`/api/pantry/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus, userId: activeUser?.id }),
    });
    if (res.ok) {
      notify(
        `${item.displayName} marked ${
          nextStatus === "in_stock"
            ? "In Stock"
            : nextStatus === "running_low"
              ? "Running Low"
              : "Out of Stock"
        }`
      );
    } else {
      await loadPantry();
    }
  };

  const handleAddToShopList = async (item: PantryItemRow) => {
    if (inFlightAddIdsRef.current.has(item.id)) return;
    inFlightAddIdsRef.current.add(item.id);
    setAddingToShopIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      const isInStock = item.status === "in_stock";
      const res = await fetch("/api/shopping-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_item",
          source: isInStock ? "manual" : "pantry_low",
          canonicalIngredientId: item.canonicalIngredientId,
          displayName: item.displayName,
          requiredQtySummary: isInStock ? "Added from pantry" : "Pantry restock",
          packagesToBuy: 1,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to add item to grocery list");
      }
      notify(
        json.alreadyOnList
          ? `${item.displayName} is already on your grocery list`
          : `Added ${item.displayName} to grocery list`,
        json.alreadyOnList ? "info" : "success"
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to add item to grocery list",
        "error"
      );
    } finally {
      inFlightAddIdsRef.current.delete(item.id);
      setAddingToShopIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* Header + Spice Cupboard Scanner Trigger */}
      <section className="flex items-center justify-between gap-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm">
        <div>
          <h1 className="text-lg font-bold">Pantry & Spices</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            In Stock items deduct automatically ($0.00) from meal plans.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          data-testid="open-pantry-scanner"
          className="flex shrink-0 items-center gap-1.5 rounded-2xl bg-emerald-600 px-3.5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
        >
          <Camera className="h-4 w-4" />
          Scan Cupboard
        </button>
      </section>

      {/* Unified Search & Add Bar + Filters */}
      <div className="space-y-2">
        <form onSubmit={handleAddItem} className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-secondary)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search or add pantry item (e.g., Heavy Cream)..."
              aria-label="Search or add item"
              data-testid="pantry-search-add-input"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-2 pl-9 pr-8 text-sm"
            />
            {query.length > 0 && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-2 rounded-md p-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <select
              value={newLocation}
              onChange={(e) => setNewLocation(e.target.value as PantryLocation)}
              aria-label="Location"
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs"
            >
              <option value="pantry">Pantry</option>
              <option value="spice_rack">Spice Rack</option>
              <option value="fridge">Fridge</option>
              <option value="freezer">Freezer</option>
            </select>
            <button
              type="submit"
              disabled={!canAddFromBar}
              aria-label="Add pantry item"
              data-testid="pantry-add-btn"
              title={
                exactMatchShown
                  ? "Already in pantry"
                  : trimmedQuery
                    ? `Add "${trimmedQuery}" to ${LOCATION_LABELS[newLocation]}`
                    : "Type an item name to add"
              }
              className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
            >
              <Plus className="h-4 w-4" />
              <span>{addingItem ? "Adding..." : "Add"}</span>
            </button>
          </div>
        </form>

        <div className="flex flex-wrap gap-1.5">
          {LOCATIONS.map((loc) => (
            <button
              key={loc.id}
              type="button"
              onClick={() => setLocFilter(loc.id)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                locFilter === loc.id
                  ? "bg-emerald-600 text-white"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              }`}
            >
              {loc.label}
            </button>
          ))}
        </div>

        <div className="flex gap-1.5 text-xs">
          {(
            [
              ["all", "All Statuses"],
              ["in_stock", "In Stock"],
              ["running_low", "Running Low"],
              ["out_of_stock", "Out of Stock"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setStatusFilter(val)}
              className={`rounded-lg px-2.5 py-1 font-medium ${
                statusFilter === val
                  ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                  : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Pantry Items List */}
      <div className="space-y-2">
        {filtered.length === 0 ? (
          (() => {
            const hiddenMatch =
              normalizedQuery.length > 0 && (locFilter !== "all" || statusFilter !== "all")
                ? items.find(
                    (i) =>
                      i.displayName.toLowerCase().includes(normalizedQuery) ||
                      i.canonicalName.toLowerCase().includes(normalizedQuery)
                  )
                : undefined;

            return (
              <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center text-sm text-[var(--text-secondary)] space-y-3">
                <Sparkles className="mx-auto h-5 w-5 text-emerald-600" />
                {trimmedQuery ? (
                  <>
                    <p>
                      No matching pantry items for{" "}
                      <span className="font-semibold text-[var(--text-primary)]">
                        &ldquo;{trimmedQuery}&rdquo;
                      </span>
                      .
                    </p>
                    {hiddenMatch && (
                      <p className="text-xs">
                        Found{" "}
                        <span className="font-semibold text-[var(--text-primary)]">
                          {hiddenMatch.displayName}
                        </span>{" "}
                        under {LOCATION_LABELS[hiddenMatch.location]}.{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setLocFilter("all");
                            setStatusFilter("all");
                          }}
                          className="font-semibold text-emerald-600 underline dark:text-emerald-400"
                        >
                          Show all filters
                        </button>
                      </p>
                    )}
                    {canAddFromBar && (
                      <div>
                        <button
                          type="button"
                          onClick={submitQuickAdd}
                          data-testid="pantry-empty-add-btn"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-700"
                        >
                          <Plus className="h-4 w-4" />
                          Add &ldquo;{trimmedQuery}&rdquo; to {LOCATION_LABELS[newLocation]}
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <p>
                    No matching pantry items. Type an item above to add one or scan your spice cupboard.
                  </p>
                )}
              </div>
            );
          })()
        ) : (
          filtered.map((item) => (
            <div
              key={item.id}
              data-testid={`pantry-row-${item.canonicalName}`}
              className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold">{item.displayName}</div>
                  <div className="text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                    {item.location.replace("_", " ")}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {/* 3-State Segmented Control */}
                  <div className="inline-flex rounded-xl bg-[var(--bg-subtle)] p-1 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => handleSetStatus(item, "in_stock")}
                      className={`rounded-lg px-2.5 py-1 transition ${
                        item.status === "in_stock"
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      In Stock
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetStatus(item, "running_low")}
                      className={`rounded-lg px-2.5 py-1 transition ${
                        item.status === "running_low"
                          ? "bg-amber-500 text-white shadow-xs"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      Low
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetStatus(item, "out_of_stock")}
                      className={`rounded-lg px-2.5 py-1 transition ${
                        item.status === "out_of_stock"
                          ? "bg-rose-600 text-white shadow-xs"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      Out
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleAddToShopList(item)}
                    disabled={Boolean(addingToShopIds[item.id])}
                    aria-label={`Add ${item.displayName} to grocery list`}
                    title={`Add ${item.displayName} to grocery list`}
                    data-testid={`pantry-quick-add-${item.canonicalName}`}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950/80"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {(item.status === "running_low" || item.status === "out_of_stock") && (
                <div className="mt-2 flex items-center justify-between border-t border-[var(--border-subtle)] pt-2">
                  <span className="text-xs text-amber-700 dark:text-amber-300">
                    {item.status === "running_low"
                      ? "Running low — restock when ready"
                      : "Out of stock — priced in upcoming recipes"}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleAddToShopList(item)}
                    disabled={Boolean(addingToShopIds[item.id])}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-200 disabled:opacity-50 dark:bg-amber-950/60 dark:text-amber-200"
                  >
                    <ShoppingCart className="h-3 w-3" />
                    Add to List
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <PantryScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onSaved={loadPantry}
      />
    </div>
  );
}
