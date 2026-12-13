"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  ShoppingCart,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Trash2,
  Tag,
  ChevronDown,
  ChevronUp,
  Layers,
  Wallet,
  X,
} from "lucide-react";
import {
  formatCents,
  formatShortDate,
  getOrderedDayNamesForWeekStartDate,
  getWeekStartIso,
} from "@/lib/format";
import { parseNumericDraft } from "@/lib/numeric-input";
import type { MealPlanPricingResult } from "@/lib/pricing/types";
import { useApp } from "@/components/providers/AppProvider";
import { BudgetPlannerModal } from "@/components/plan/BudgetPlannerModal";
import { QuickAddStoreItemModal } from "@/components/stores/QuickAddStoreItemModal";
import { QuantityStepper } from "@/components/ui/QuantityStepper";

interface PlanEntry {
  id: string;
  recipeId: string;
  dayOfWeek: number;
  mealSlot: "breakfast" | "lunch" | "dinner" | "snack";
  servingsOverride: number | null;
  cookedAt: string | null;
  recipe: {
    id: string;
    title: string;
    servings: number;
    prepTimeMinutes: number | null;
    cookTimeMinutes: number | null;
  };
}

interface PlanResponse {
  plan: {
    id: string;
    weekStartDate: string;
    title: string;
    targetBudgetCents: number | null;
  };
  weekStartDay: 0 | 1;
  dayLabels: string[];
  store: { id: string; name: string; location: string };
  entries: PlanEntry[];
  pricing: MealPlanPricingResult;
}

interface RecipeOption {
  id: string;
  title: string;
  servings: number;
  estimatedCheckoutCents: number;
  unpricedCount: number;
}

export default function PlanPage() {
  const router = useRouter();
  const { weekStartDay, notify } = useApp();
  const [selectedWeekStart, setSelectedWeekStart] = useState<string | null>(null);
  const [data, setData] = useState<PlanResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [showPantryCovered, setShowPantryCovered] = useState(false);
  const [showPooledList, setShowPooledList] = useState(true);
  const [addMealOpen, setAddMealOpen] = useState(false);
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [recipeOptions, setRecipeOptions] = useState<RecipeOption[]>([]);
  const [selectedRecipeId, setSelectedRecipeId] = useState("");
  const [selectedDay, setSelectedDay] = useState(0);
  const [selectedSlot, setSelectedSlot] = useState<"breakfast" | "lunch" | "dinner" | "snack">("dinner");
  const [selectedServingsInput, setSelectedServingsInput] = useState("4");

  const [quickPriceTarget, setQuickPriceTarget] = useState<{
    canonicalName: string;
    displayName: string;
  } | null>(null);

  const loadPlan = useCallback(async () => {
    try {
      const endpoint = selectedWeekStart
        ? `/api/meal-plans?week=${selectedWeekStart}`
        : "/api/meal-plans";
      const res = await fetch(endpoint, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as PlanResponse;
        setData(json);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedWeekStart]);

  useEffect(() => {
    setLoading(true);
    loadPlan();
  }, [loadPlan]);

  const openAddMeal = async () => {
    setAddMealOpen(true);
    try {
      const res = await fetch("/api/recipes", { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        const list = (json.recipes ?? []) as RecipeOption[];
        setRecipeOptions(list);
        const chosen =
          (selectedRecipeId && list.find((r) => r.id === selectedRecipeId)) ||
          list[0];
        if (chosen) {
          setSelectedRecipeId(chosen.id);
          setSelectedServingsInput(String(chosen.servings));
        }
      }
    } catch {
      // ignore
    }
  };

  const addServingsParsed = parseNumericDraft(selectedServingsInput, {
    mode: "integer",
    min: 1,
  });
  const selectedRecipeOption = recipeOptions.find((r) => r.id === selectedRecipeId);

  const handleAddMeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !selectedRecipeId || !addServingsParsed.valid || addServingsParsed.value === null) {
      return;
    }
    const servingsOverride =
      selectedRecipeOption && addServingsParsed.value !== selectedRecipeOption.servings
        ? addServingsParsed.value
        : null;
    const res = await fetch(`/api/meal-plans/${data.plan.id}/entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipeId: selectedRecipeId,
        dayOfWeek: selectedDay,
        mealSlot: selectedSlot,
        servingsOverride,
      }),
    });
    if (res.ok) {
      notify("Added meal to weekly plan");
      setAddMealOpen(false);
      await loadPlan();
    } else {
      notify("Failed to add meal", "error");
    }
  };

  const handleToggleCooked = async (entry: PlanEntry) => {
    const res = await fetch(`/api/meal-plans/entries/${entry.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cooked: !entry.cookedAt }),
    });
    if (res.ok) {
      await loadPlan();
    }
  };

  const handleChangeServings = async (entry: PlanEntry, delta: number) => {
    const current = entry.servingsOverride ?? entry.recipe.servings;
    const next = Math.max(1, current + delta);
    const res = await fetch(`/api/meal-plans/entries/${entry.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        servingsOverride: next === entry.recipe.servings ? null : next,
      }),
    });
    if (res.ok) {
      await loadPlan();
    }
  };

  const handleRemoveEntry = async (entryId: string) => {
    const res = await fetch(`/api/meal-plans/entries/${entryId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      notify("Removed meal from plan", "info");
      await loadPlan();
    }
  };

  const handleSyncToShop = async () => {
    if (!data) return;
    setSyncing(true);
    try {
      const res = await fetch("/api/shopping-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync", mealPlanId: data.plan.id }),
      });
      if (res.ok) {
        notify("Shopping list synced with active meal plan");
        router.push("/shop");
      } else {
        notify("Failed to sync shopping list", "error");
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleAddRunningLowToList = async (item: {
    canonicalIngredientId: string;
    displayName: string;
    storeItemId: string | null;
    aisleId: string | null;
    packageLabel: string | null;
    estimatedRestockCents: number | null;
    requiredQtySummary: string;
  }) => {
    const res = await fetch("/api/shopping-list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "add_item",
        source: "pantry_low",
        canonicalIngredientId: item.canonicalIngredientId,
        storeItemId: item.storeItemId,
        aisleId: item.aisleId,
        displayName: item.displayName,
        requiredQtySummary: `Restock (${item.requiredQtySummary})`,
        packagesToBuy: 1,
        packageLabel: item.packageLabel ?? "1 unit",
        unitPriceCents: item.estimatedRestockCents ?? 0,
      }),
    });
    if (res.ok) {
      const json = await res.json();
      notify(
        json.alreadyOnList
          ? `${item.displayName} is already on your shopping list`
          : `Added ${item.displayName} to shopping list`
      );
    }
  };

  const displayedWeekStart =
    data?.plan.weekStartDate ??
    selectedWeekStart ??
    getWeekStartIso(weekStartDay, 0);
  const dayNames =
    data?.dayLabels ?? getOrderedDayNamesForWeekStartDate(displayedWeekStart);

  const shiftWeek = (offset: number) => {
    const effectiveStartDay = data?.weekStartDay ?? weekStartDay;
    const base = selectedWeekStart ?? data?.plan.weekStartDate ?? getWeekStartIso(effectiveStartDay, 0);
    setSelectedWeekStart(getWeekStartIso(effectiveStartDay, offset, base));
  };

  const handleClearTargetBudget = async () => {
    if (!data) return;
    const res = await fetch(`/api/meal-plans/${data.plan.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetBudgetCents: null }),
    });
    if (res.ok) {
      notify("Cleared weekly target budget", "info");
      await loadPlan();
    }
  };

  const pricing = data?.pricing;
  const targetBudgetCents = data?.plan.targetBudgetCents ?? null;
  const budgetDeltaCents =
    targetBudgetCents !== null && pricing
      ? targetBudgetCents - pricing.estimatedCheckoutCents
      : null;

  return (
    <div className="space-y-4">
      {/* Week Header */}
      <div className="flex items-center justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 shadow-sm">
        <button
          type="button"
          onClick={() => shiftWeek(-1)}
          aria-label="Previous week"
          className="rounded-xl p-2 hover:bg-[var(--bg-subtle)]"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="text-center">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            Weekly Plan
          </div>
          <div data-testid="plan-week-title" className="text-sm font-bold">
            Week of {formatShortDate(displayedWeekStart)}
          </div>
        </div>
        <button
          type="button"
          onClick={() => shiftWeek(1)}
          aria-label="Next week"
          className="rounded-xl p-2 hover:bg-[var(--bg-subtle)]"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      {/* Dual Price Hero Card */}
      <section className="rounded-3xl border border-emerald-500/25 bg-gradient-to-br from-emerald-600 to-teal-700 p-5 text-white shadow-md">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-emerald-100">
              Estimated Checkout Cost
            </div>
            <div
              data-testid="plan-checkout-cost"
              className="mt-0.5 text-3xl font-extrabold tracking-tight tabular-nums"
            >
              {loading ? "—" : formatCents(pricing?.estimatedCheckoutCents ?? 0)}
            </div>
            <div className="mt-1 text-xs text-emerald-100/90">
              {data?.store.name} · {data?.store.location}
            </div>
          </div>

          <div className="rounded-2xl bg-white/15 px-3 py-2 text-right backdrop-blur-sm">
            <div className="text-[11px] font-medium text-emerald-100">
              Per Serving (Amortized)
            </div>
            <div
              data-testid="plan-amortized-cost"
              className="text-lg font-bold tabular-nums"
            >
              {loading ? "—" : formatCents(pricing?.perServingAmortizedCents ?? 0)}
            </div>
            <div className="text-[10px] text-emerald-100/80 tabular-nums">
              {pricing?.totalServings ?? 0} servings ·{" "}
              {formatCents(pricing?.amortizedTotalCents ?? 0)} consumed
            </div>
          </div>
        </div>

        {/* Target Budget Progress */}
        {targetBudgetCents !== null && budgetDeltaCents !== null && (
          <div
            data-testid="plan-target-budget-banner"
            className={`mt-3 flex items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold ${
              budgetDeltaCents >= 0
                ? "bg-white/15 text-emerald-50"
                : "bg-amber-400/25 text-amber-50"
            }`}
          >
            <span className="flex items-center gap-1.5 tabular-nums">
              <Wallet className="h-3.5 w-3.5" />
              Target Budget {formatCents(targetBudgetCents)} ·{" "}
              {budgetDeltaCents >= 0
                ? `${formatCents(budgetDeltaCents)} under budget`
                : `${formatCents(Math.abs(budgetDeltaCents))} over budget`}
            </span>
            <button
              type="button"
              onClick={handleClearTargetBudget}
              aria-label="Clear target budget"
              className="rounded-md p-0.5 text-white/80 hover:bg-white/15 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Unpriced Indicator inside Hero */}
        {pricing && pricing.unpricedCount > 0 && (
          <div className="mt-3 flex items-center justify-between rounded-xl bg-amber-400/20 px-3 py-2 text-xs font-medium text-amber-50">
            <span className="flex items-center gap-1.5">
              <Tag className="h-3.5 w-3.5" />+ {pricing.unpricedCount} unpriced{" "}
              {pricing.unpricedCount === 1 ? "ingredient" : "ingredients"} not yet in store catalog
            </span>
          </div>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={openAddMeal}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/20 px-3 py-2.5 text-sm font-semibold text-white hover:bg-white/30"
          >
            <Plus className="h-4 w-4" />
            Add Meal
          </button>
          <button
            type="button"
            onClick={() => setBudgetModalOpen(true)}
            disabled={!data}
            data-testid="open-budget-planner-btn"
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/20 px-3 py-2.5 text-sm font-semibold text-white hover:bg-white/30 disabled:opacity-60"
          >
            <Wallet className="h-4 w-4" />
            Budget Plan
          </button>
          <button
            type="button"
            onClick={handleSyncToShop}
            disabled={syncing || !data}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-white px-3 py-2.5 text-sm font-bold text-emerald-800 shadow-sm hover:bg-emerald-50 disabled:opacity-60"
          >
            <ShoppingCart className="h-4 w-4" />
            {syncing ? "Syncing..." : "Sync Shop List"}
          </button>
        </div>
      </section>

      {/* Unpriced Ingredients Transparency */}
      {pricing && pricing.unpricedItems.length > 0 && data && (
        <section className="rounded-2xl border border-amber-500/40 bg-amber-50/70 p-3.5 dark:bg-amber-950/25">
          <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
            <Tag className="h-4 w-4" />
            Unpriced Ingredients (+ {pricing.unpricedItems.length})
          </div>
          <div className="space-y-2">
            {pricing.unpricedItems.map((u) => (
              <div
                key={u.canonicalName}
                className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-surface)] px-3 py-2 text-sm shadow-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold">{u.displayName}</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Needs {u.requiredQtySummary}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setQuickPriceTarget({
                      canonicalName: u.canonicalName,
                      displayName: u.displayName,
                    })
                  }
                  className="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-600"
                >
                  + Add Price
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Running Low Warnings with 1-Tap Add to List */}
      {pricing && pricing.runningLowItems.length > 0 && (
        <section className="rounded-2xl border border-amber-500/30 bg-[var(--bg-surface)] p-3.5 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4" />
              Running Low in Pantry ($0.00 assumed)
            </div>
          </div>
          <div className="space-y-2">
            {pricing.runningLowItems.map((item) => (
              <div
                key={item.canonicalIngredientId}
                className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-subtle)] px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold">
                      {item.displayName}
                    </span>
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                      Running Low
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Used: {item.requiredQtySummary}
                    {item.packageLabel && item.estimatedRestockCents !== null
                      ? ` · Restock ${item.packageLabel} (${formatCents(item.estimatedRestockCents)})`
                      : ""}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleAddRunningLowToList(item)}
                  className="shrink-0 rounded-xl border border-amber-500/40 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:bg-amber-950/60 dark:text-amber-200"
                >
                  Add to List
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Scheduled Meals */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            Scheduled Meals ({data?.entries.length ?? 0})
          </h2>
        </div>

        {!loading && data?.entries.length === 0 && (
          <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center text-sm text-[var(--text-secondary)]">
            No meals planned for this week yet. Tap <strong>Add Meal</strong> above to get started.
          </div>
        )}

        <div className="space-y-2.5">
          {data?.entries.map((entry) => {
            const effectiveServings = entry.servingsOverride ?? entry.recipe.servings;
            return (
              <div
                key={entry.id}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                      <span>{dayNames[entry.dayOfWeek] ?? "Day"}</span>
                      <span>·</span>
                      <span>{entry.mealSlot}</span>
                      {entry.cookedAt && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" /> Cooked
                        </span>
                      )}
                    </div>
                    <Link
                      href={`/recipes/${entry.recipe.id}?servings=${effectiveServings}`}
                      className="mt-0.5 block truncate text-base font-bold hover:text-emerald-600 dark:hover:text-emerald-400"
                    >
                      {entry.recipe.title}
                    </Link>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRemoveEntry(entry.id)}
                    aria-label={`Remove ${entry.recipe.title}`}
                    className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="text-[var(--text-secondary)]">Servings:</span>
                    <button
                      type="button"
                      onClick={() => handleChangeServings(entry, -1)}
                      aria-label={`Decrease servings for ${entry.recipe.title}`}
                      className="h-6 w-6 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] font-bold"
                    >
                      -
                    </button>
                    <span className="w-6 text-center font-semibold tabular-nums">
                      {effectiveServings}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleChangeServings(entry, 1)}
                      aria-label={`Increase servings for ${entry.recipe.title}`}
                      className="h-6 w-6 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] font-bold"
                    >
                      +
                    </button>
                    {entry.servingsOverride !== null &&
                      entry.servingsOverride !== entry.recipe.servings && (
                        <span className="text-[11px] text-[var(--text-secondary)]">
                          (base {entry.recipe.servings})
                        </span>
                      )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleToggleCooked(entry)}
                    className={`rounded-xl px-3 py-1 text-xs font-semibold transition ${
                      entry.cookedAt
                        ? "bg-emerald-600 text-white"
                        : "border border-[var(--border-subtle)] bg-[var(--bg-subtle)] hover:border-emerald-500/40"
                    }`}
                  >
                    {entry.cookedAt ? "Cooked ✓" : "Mark Cooked"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Pooled Minimum-Purchase Breakdown */}
      {pricing && pricing.itemsToBuy.length > 0 && (
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-xs">
          <button
            type="button"
            onClick={() => setShowPooledList((v) => !v)}
            className="flex w-full items-center justify-between text-left"
          >
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              <Layers className="h-4 w-4 text-emerald-600" />
              Pooled Store Purchases ({pricing.itemsToBuy.length})
            </div>
            {showPooledList ? (
              <ChevronUp className="h-4 w-4 text-[var(--text-secondary)]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[var(--text-secondary)]" />
            )}
          </button>

          {showPooledList && (
            <div className="mt-3 divide-y divide-[var(--border-subtle)]">
              {pricing.itemsToBuy.map((item) => (
                <div
                  key={item.storeItemId}
                  className="flex items-center justify-between gap-2 py-2.5 text-sm"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{item.displayName}</div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {item.packagesToBuy} × {item.packageLabel} · Need{" "}
                      {item.requiredQtySummary}
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-bold tabular-nums">
                    {formatCents(item.lineTotalCents)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Pantry Covered ($0.00) */}
      {pricing && pricing.pantryCoveredItems.length > 0 && (
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-xs">
          <button
            type="button"
            onClick={() => setShowPantryCovered((v) => !v)}
            className="flex w-full items-center justify-between text-left"
          >
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              <Sparkles className="h-4 w-4" />
              Covered by Pantry ($0.00 · {pricing.pantryCoveredItems.length} items)
            </div>
            {showPantryCovered ? (
              <ChevronUp className="h-4 w-4 text-[var(--text-secondary)]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[var(--text-secondary)]" />
            )}
          </button>

          {showPantryCovered && (
            <div className="mt-3 space-y-1.5 text-sm">
              {pricing.pantryCoveredItems.map((item) => (
                <div
                  key={item.canonicalIngredientId}
                  className="flex items-center justify-between rounded-xl bg-[var(--bg-subtle)] px-3 py-1.5"
                >
                  <span>
                    {item.displayName}{" "}
                    <span className="text-xs text-[var(--text-secondary)]">
                      ({item.requiredQtySummary})
                    </span>
                  </span>
                  <span className="font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                    $0.00
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Add Meal Modal */}
      {addMealOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <form
            onSubmit={handleAddMeal}
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-3"
          >
            <h3 className="text-base font-bold">Add Meal to Week</h3>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Recipe
              </label>
              <select
                value={selectedRecipeId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedRecipeId(nextId);
                  const found = recipeOptions.find((r) => r.id === nextId);
                  if (found) {
                    setSelectedServingsInput(String(found.servings));
                  }
                }}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-sm"
              >
                {recipeOptions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title} ({formatCents(r.estimatedCheckoutCents)} est.)
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label
                  htmlFor="add-meal-day"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Day
                </label>
                <select
                  id="add-meal-day"
                  data-testid="add-meal-day-select"
                  aria-label="Day"
                  value={selectedDay}
                  onChange={(e) => setSelectedDay(Number(e.target.value))}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
                >
                  {dayNames.map((d, idx) => (
                    <option key={`${d}-${idx}`} value={idx}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Slot
                </label>
                <select
                  value={selectedSlot}
                  onChange={(e) =>
                    setSelectedSlot(
                      e.target.value as "breakfast" | "lunch" | "dinner" | "snack"
                    )
                  }
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
                >
                  <option value="dinner">Dinner</option>
                  <option value="lunch">Lunch</option>
                  <option value="breakfast">Breakfast</option>
                  <option value="snack">Snack</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="add-meal-servings"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Servings
                </label>
                <QuantityStepper
                  id="add-meal-servings"
                  value={selectedServingsInput}
                  onValueChange={setSelectedServingsInput}
                  min={1}
                  ariaLabel="Servings"
                  data-testid="add-meal-servings-stepper"
                />
              </div>
            </div>

            {selectedRecipeOption &&
              addServingsParsed.valid &&
              addServingsParsed.value !== null &&
              addServingsParsed.value !== selectedRecipeOption.servings && (
                <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  Scaled from {selectedRecipeOption.servings} default servings (
                  {Number(
                    (addServingsParsed.value / selectedRecipeOption.servings).toFixed(2)
                  )}
                  ×)
                </p>
              )}

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAddMealOpen(false)}
                className="flex-1 rounded-xl border border-[var(--border-subtle)] py-2.5 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!addServingsParsed.valid || !selectedRecipeId}
                data-testid="confirm-add-meal-btn"
                className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Add Meal
              </button>
            </div>
          </form>
        </div>
      )}

      {quickPriceTarget && data && (
        <QuickAddStoreItemModal
          open={true}
          storeId={data.store.id}
          initialCanonicalName={quickPriceTarget.canonicalName}
          initialDisplayName={quickPriceTarget.displayName}
          onClose={() => setQuickPriceTarget(null)}
          onSaved={loadPlan}
        />
      )}

      {data && (
        <BudgetPlannerModal
          open={budgetModalOpen}
          planId={data.plan.id}
          existingEntryCount={data.entries.length}
          initialTargetBudgetCents={data.plan.targetBudgetCents}
          dayNames={dayNames}
          onClose={() => setBudgetModalOpen(false)}
          onApplied={loadPlan}
          notify={notify}
        />
      )}
    </div>
  );
}
