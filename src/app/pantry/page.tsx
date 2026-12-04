"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Plus, Search, ShoppingCart, Sparkles } from "lucide-react";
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

export default function PantryPage() {
  const { activeUser, notify } = useApp();
  const [items, setItems] = useState<PantryItemRow[]>([]);
  const [search, setSearch] = useState("");
  const [locFilter, setLocFilter] = useState<"all" | PantryLocation>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | PantryStatus>("all");

  const [newName, setNewName] = useState("");
  const [newLocation, setNewLocation] = useState<PantryLocation>("pantry");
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

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const res = await fetch("/api/pantry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newName.trim(),
        status: "in_stock",
        location: newLocation,
        userId: activeUser?.id,
      }),
    });
    if (res.ok) {
      setNewName("");
      notify("Added to pantry as In Stock");
      await loadPantry();
    }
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

  const filtered = items.filter((item) => {
    if (locFilter !== "all" && item.location !== locFilter) return false;
    if (statusFilter !== "all" && item.status !== statusFilter) return false;
    if (
      search.trim() &&
      !item.displayName.toLowerCase().includes(search.trim().toLowerCase())
    ) {
      return false;
    }
    return true;
  });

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

      {/* Quick Add Bar */}
      <form onSubmit={handleAddItem} className="flex gap-2">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Add staple or spice (e.g., Heavy Cream)..."
          className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
        />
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
          aria-label="Add pantry item"
          className="rounded-xl bg-slate-900 px-3 py-2 text-white dark:bg-slate-100 dark:text-slate-900"
        >
          <Plus className="h-4 w-4" />
        </button>
      </form>

      {/* Search & Filters */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-[var(--text-secondary)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search pantry..."
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-2 pl-9 pr-3 text-sm"
          />
        </div>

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
          <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center text-sm text-[var(--text-secondary)]">
            <Sparkles className="mx-auto mb-2 h-5 w-5 text-emerald-600" />
            No matching pantry items. Try scanning your spice cupboard or adding staples above.
          </div>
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
