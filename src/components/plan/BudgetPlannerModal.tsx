"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, Sparkles, Star, Wallet, X } from "lucide-react";
import { formatCents } from "@/lib/format";
import type {
  BudgetBasis,
  BudgetPlanGenerationResult,
  BudgetPlanMode,
  BudgetSuggestionItem,
  MealSlot,
} from "@/lib/meal-plan/budget-planner";
import type { MealPlanPricingResult } from "@/lib/pricing/types";
import { parseDollarsToCents, parseNumericDraft } from "@/lib/numeric-input";
import { NumericInput } from "@/components/ui/NumericInput";
import { QuantityStepper } from "@/components/ui/QuantityStepper";

interface EditableSuggestion extends BudgetSuggestionItem {
  selected: boolean;
  servingsDraft: string;
}

interface BudgetPlannerModalProps {
  open: boolean;
  planId: string;
  existingEntryCount: number;
  initialTargetBudgetCents: number | null;
  dayNames: string[];
  onClose: () => void;
  onApplied: () => Promise<void>;
  notify: (text: string, tone?: "success" | "error" | "info") => void;
}

export function BudgetPlannerModal({
  open,
  planId,
  existingEntryCount,
  initialTargetBudgetCents,
  dayNames,
  onClose,
  onApplied,
  notify,
}: BudgetPlannerModalProps) {
  const [budgetInput, setBudgetInput] = useState("35.00");
  const [mealCountInput, setMealCountInput] = useState("3");
  const [servingsInput, setServingsInput] = useState("4");
  const [budgetBasis, setBudgetBasis] = useState<BudgetBasis>("checkout");
  const [mode, setMode] = useState<BudgetPlanMode>("replace");
  const [pantryFirst, setPantryFirst] = useState(true);
  const [preferTopRated, setPreferTopRated] = useState(true);

  const [generating, setGenerating] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [applying, setApplying] = useState(false);

  const [generation, setGeneration] = useState<BudgetPlanGenerationResult | null>(null);
  const [editableItems, setEditableItems] = useState<EditableSuggestion[]>([]);
  const [projectedPricing, setProjectedPricing] =
    useState<MealPlanPricingResult | null>(null);
  const [pooledSavingsCents, setPooledSavingsCents] = useState(0);
  const [remainingBudgetCents, setRemainingBudgetCents] = useState(0);

  const recalcEpochRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setBudgetInput(
      initialTargetBudgetCents && initialTargetBudgetCents > 0
        ? (initialTargetBudgetCents / 100).toFixed(2)
        : "35.00"
    );
    setGeneration(null);
    setEditableItems([]);
    setProjectedPricing(null);
  }, [open, initialTargetBudgetCents]);

  if (!open) return null;

  const budgetParsed = parseDollarsToCents(budgetInput);
  const mealCountParsed = parseNumericDraft(mealCountInput, {
    mode: "integer",
    min: 1,
    max: 14,
  });
  const servingsParsed = parseNumericDraft(servingsInput, {
    mode: "integer",
    min: 1,
    max: 24,
  });

  const canGenerate =
    !generating &&
    budgetParsed.valid &&
    budgetParsed.cents !== null &&
    budgetParsed.cents > 0 &&
    mealCountParsed.valid &&
    mealCountParsed.value !== null &&
    servingsParsed.valid &&
    servingsParsed.value !== null;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGenerate || budgetParsed.cents === null) return;
    setGenerating(true);
    try {
      const res = await fetch(`/api/meal-plans/${planId}/budget-plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate",
          targetBudgetCents: budgetParsed.cents,
          budgetBasis,
          mealCount: mealCountParsed.value,
          servingsPerMeal: servingsParsed.value,
          mode: existingEntryCount > 0 ? mode : "replace",
          pantryFirst,
          preferTopRated,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to generate budget plan");
      }
      const result = json as BudgetPlanGenerationResult;
      setGeneration(result);
      setEditableItems(
        result.suggestions.map((s) => ({
          ...s,
          selected: true,
          servingsDraft: String(s.effectiveServings),
        }))
      );
      setProjectedPricing(result.projectedPricing);
      setPooledSavingsCents(result.pooledSavingsCents);
      setRemainingBudgetCents(result.remainingBudgetCents);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to generate budget plan",
        "error"
      );
    } finally {
      setGenerating(false);
    }
  };

  const triggerRecalculate = async (nextItems: EditableSuggestion[]) => {
    const budgetCents =
      budgetParsed.valid && budgetParsed.cents !== null
        ? budgetParsed.cents
        : generation?.targetBudgetCents ?? 0;

    const selectedEntries = nextItems
      .filter((item) => item.selected)
      .map((item) => {
        const parsed = parseNumericDraft(item.servingsDraft, {
          mode: "integer",
          min: 1,
          max: 24,
        });
        const effServings =
          parsed.valid && parsed.value !== null
            ? parsed.value
            : item.effectiveServings;
        return {
          recipeId: item.recipeId,
          dayOfWeek: item.dayOfWeek,
          mealSlot: item.mealSlot,
          servingsOverride:
            effServings !== item.baseServings ? effServings : null,
        };
      });

    const epoch = ++recalcEpochRef.current;
    setRecalculating(true);
    try {
      const res = await fetch(`/api/meal-plans/${planId}/budget-plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "recalculate",
          targetBudgetCents: budgetCents,
          budgetBasis,
          mode: existingEntryCount > 0 ? mode : "replace",
          entries: selectedEntries,
        }),
      });
      if (!res.ok) return;
      const json = await res.json();
      if (epoch !== recalcEpochRef.current) return;
      setProjectedPricing(json.projectedPricing);
      setPooledSavingsCents(json.pooledSavingsCents);
      setRemainingBudgetCents(json.remainingBudgetCents);
    } finally {
      if (epoch === recalcEpochRef.current) {
        setRecalculating(false);
      }
    }
  };

  const updateItem = (
    index: number,
    patch: Partial<EditableSuggestion>,
    shouldRecalc: boolean
  ) => {
    const next = editableItems.map((item, idx) =>
      idx === index ? { ...item, ...patch } : item
    );
    setEditableItems(next);
    if (shouldRecalc) {
      void triggerRecalculate(next);
    }
  };

  const selectedItems = editableItems.filter((i) => i.selected);
  const allServingsValid = selectedItems.every((i) => {
    const p = parseNumericDraft(i.servingsDraft, {
      mode: "integer",
      min: 1,
      max: 24,
    });
    return p.valid && p.value !== null;
  });

  const handleApply = async () => {
    if (selectedItems.length === 0 || !allServingsValid) return;
    setApplying(true);
    try {
      const targetBudgetCents =
        budgetParsed.valid && budgetParsed.cents !== null
          ? budgetParsed.cents
          : generation?.targetBudgetCents ?? null;

      const entries = selectedItems.map((item) => {
        const parsed = parseNumericDraft(item.servingsDraft, {
          mode: "integer",
          min: 1,
          max: 24,
        });
        const effServings =
          parsed.valid && parsed.value !== null
            ? parsed.value
            : item.effectiveServings;
        return {
          recipeId: item.recipeId,
          dayOfWeek: item.dayOfWeek,
          mealSlot: item.mealSlot,
          servingsOverride:
            effServings !== item.baseServings ? effServings : null,
        };
      });

      const res = await fetch(`/api/meal-plans/${planId}/budget-plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "apply",
          mode: existingEntryCount > 0 ? mode : "replace",
          targetBudgetCents,
          entries,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to apply budget meal plan");
      }
      notify(`Applied ${json.appliedCount} budget meals to weekly plan`);
      await onApplied();
      onClose();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to apply budget meal plan",
        "error"
      );
    } finally {
      setApplying(false);
    }
  };

  const activeMetricCents =
    projectedPricing === null
      ? 0
      : budgetBasis === "amortized"
        ? projectedPricing.amortizedTotalCents
        : projectedPricing.estimatedCheckoutCents;
  const activeBudgetTargetCents =
    budgetParsed.valid && budgetParsed.cents !== null
      ? budgetParsed.cents
      : generation?.targetBudgetCents ?? 0;
  const isUnderBudget =
    projectedPricing !== null && activeMetricCents <= activeBudgetTargetCents;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Generate Within Budget"
        className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl sm:rounded-3xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              <Wallet className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-bold">Plan Within Budget</h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Pools shared ingredients &amp; pantry items across saved recipes
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close budget planner"
            className="rounded-xl p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <form onSubmit={handleGenerate} className="space-y-3">
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label
                  htmlFor="budget-target-usd"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Target Budget ($)
                </label>
                <NumericInput
                  id="budget-target-usd"
                  data-testid="budget-target-input"
                  aria-label="Target Budget (USD)"
                  mode="decimal"
                  min={1}
                  formatDecimals={2}
                  value={budgetInput}
                  onValueChange={setBudgetInput}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm font-semibold tabular-nums"
                />
              </div>
              <div>
                <label
                  htmlFor="budget-meal-count"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Meals
                </label>
                <QuantityStepper
                  id="budget-meal-count"
                  data-testid="budget-meal-count-stepper"
                  ariaLabel="Meals"
                  value={mealCountInput}
                  onValueChange={setMealCountInput}
                  min={1}
                  max={14}
                />
              </div>
              <div>
                <label
                  htmlFor="budget-servings"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Servings / Meal
                </label>
                <QuantityStepper
                  id="budget-servings"
                  data-testid="budget-servings-stepper"
                  ariaLabel="Servings per meal"
                  value={servingsInput}
                  onValueChange={setServingsInput}
                  min={1}
                  max={24}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <div className="mb-1 text-xs font-medium text-[var(--text-secondary)]">
                  Budget Measures
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setBudgetBasis("checkout")}
                    className={`rounded-lg py-1.5 transition ${
                      budgetBasis === "checkout"
                        ? "bg-[var(--bg-surface)] text-emerald-700 shadow-xs dark:text-emerald-300"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    Checkout Spend
                  </button>
                  <button
                    type="button"
                    onClick={() => setBudgetBasis("amortized")}
                    className={`rounded-lg py-1.5 transition ${
                      budgetBasis === "amortized"
                        ? "bg-[var(--bg-surface)] text-emerald-700 shadow-xs dark:text-emerald-300"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    Amortized Cost
                  </button>
                </div>
              </div>

              {existingEntryCount > 0 && (
                <div>
                  <div className="mb-1 text-xs font-medium text-[var(--text-secondary)]">
                    Existing Meals ({existingEntryCount})
                  </div>
                  <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-1 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setMode("replace")}
                      className={`rounded-lg py-1.5 transition ${
                        mode === "replace"
                          ? "bg-[var(--bg-surface)] text-emerald-700 shadow-xs dark:text-emerald-300"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      Replace Week
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode("add")}
                      className={`rounded-lg py-1.5 transition ${
                        mode === "add"
                          ? "bg-[var(--bg-surface)] text-emerald-700 shadow-xs dark:text-emerald-300"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      Add to Week
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setPantryFirst((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  pantryFirst
                    ? "border-emerald-500/40 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                    : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Pantry-First {pantryFirst ? "On" : "Off"}
              </button>
              <button
                type="button"
                onClick={() => setPreferTopRated((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  preferTopRated
                    ? "border-amber-500/40 bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                    : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                <Star className="h-3.5 w-3.5" />
                Top-Rated Boost {preferTopRated ? "On" : "Off"}
              </button>
            </div>

            <button
              type="submit"
              disabled={!canGenerate}
              data-testid="generate-budget-plan-btn"
              className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              {generating ? "Finding Best Budget Mix..." : "Generate Budget Plan"}
            </button>
          </form>

          {/* Preview Results */}
          {generation && (
            <div
              data-testid="budget-plan-preview"
              className="space-y-3 border-t border-[var(--border-subtle)] pt-3"
            >
              <div
                className={`rounded-2xl px-3.5 py-2.5 text-xs font-semibold ${
                  generation.status === "no_recipes"
                    ? "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    : isUnderBudget
                      ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                      : "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                }`}
              >
                {generation.message}
              </div>

              {projectedPricing && editableItems.length > 0 && (
                <>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-2xl bg-[var(--bg-subtle)] p-2.5">
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        Checkout Cost
                      </div>
                      <div
                        data-testid="budget-projected-checkout"
                        className="text-base font-extrabold tabular-nums"
                      >
                        {recalculating
                          ? "..."
                          : formatCents(projectedPricing.estimatedCheckoutCents)}
                      </div>
                      <div
                        className={`text-[10px] font-semibold tabular-nums ${
                          remainingBudgetCents >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        {remainingBudgetCents >= 0
                          ? `${formatCents(remainingBudgetCents)} under`
                          : `${formatCents(Math.abs(remainingBudgetCents))} over`}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-[var(--bg-subtle)] p-2.5">
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        Amortized
                      </div>
                      <div
                        data-testid="budget-projected-amortized"
                        className="text-base font-extrabold tabular-nums"
                      >
                        {recalculating
                          ? "..."
                          : formatCents(projectedPricing.amortizedTotalCents)}
                      </div>
                      <div className="text-[10px] text-[var(--text-secondary)] tabular-nums">
                        {formatCents(projectedPricing.perServingAmortizedCents)}/srv
                      </div>
                    </div>

                    <div className="rounded-2xl bg-[var(--bg-subtle)] p-2.5">
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        Pooling Saved
                      </div>
                      <div className="text-base font-extrabold text-emerald-600 tabular-nums dark:text-emerald-400">
                        {formatCents(pooledSavingsCents)}
                      </div>
                      <div className="text-[10px] text-[var(--text-secondary)]">
                        shared &amp; pantry
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {editableItems.map((item, idx) => (
                      <div
                        key={`${item.recipeId}-${idx}`}
                        className={`rounded-2xl border p-3 transition ${
                          item.selected
                            ? "border-emerald-500/40 bg-[var(--bg-subtle)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] opacity-60"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              updateItem(idx, { selected: !item.selected }, true)
                            }
                            aria-label={`Include ${item.recipeTitle}`}
                            className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                          >
                            <span
                              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                                item.selected
                                  ? "border-emerald-600 bg-emerald-600 text-white"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                              }`}
                            >
                              {item.selected && <Check className="h-3.5 w-3.5" />}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-sm font-bold">
                                {item.recipeTitle}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                                <span>
                                  Solo {formatCents(item.standaloneCheckoutCents)}
                                </span>
                                {item.pantryCoveredCount > 0 && (
                                  <span className="text-emerald-600 dark:text-emerald-400">
                                    · {item.pantryCoveredCount} in pantry
                                  </span>
                                )}
                                {item.averageStars !== null && (
                                  <span>· ★ {item.averageStars}</span>
                                )}
                                {item.unpricedCount > 0 && (
                                  <span className="text-amber-600 dark:text-amber-400">
                                    · +{item.unpricedCount} unpriced
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>
                        </div>

                        {item.selected && (
                          <div className="mt-2.5 grid grid-cols-3 gap-2">
                            <select
                              aria-label={`Day for ${item.recipeTitle}`}
                              value={item.dayOfWeek}
                              onChange={(e) =>
                                updateItem(
                                  idx,
                                  { dayOfWeek: Number(e.target.value) },
                                  false
                                )
                              }
                              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium"
                            >
                              {dayNames.map((d, dIdx) => (
                                <option key={`${d}-${dIdx}`} value={dIdx}>
                                  {d}
                                </option>
                              ))}
                            </select>

                            <select
                              aria-label={`Slot for ${item.recipeTitle}`}
                              value={item.mealSlot}
                              onChange={(e) =>
                                updateItem(
                                  idx,
                                  { mealSlot: e.target.value as MealSlot },
                                  false
                                )
                              }
                              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium"
                            >
                              <option value="dinner">Dinner</option>
                              <option value="lunch">Lunch</option>
                              <option value="breakfast">Breakfast</option>
                              <option value="snack">Snack</option>
                            </select>

                            <QuantityStepper
                              ariaLabel={`Servings for ${item.recipeTitle}`}
                              value={item.servingsDraft}
                              onValueChange={(nextVal) =>
                                updateItem(idx, { servingsDraft: nextVal }, true)
                              }
                              min={1}
                              max={24}
                              className="bg-[var(--bg-surface)]"
                            />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-[var(--border-subtle)] py-2.5 text-sm font-semibold"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            disabled={
              applying ||
              selectedItems.length === 0 ||
              !allServingsValid ||
              recalculating
            }
            data-testid="apply-budget-plan-btn"
            className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {applying
              ? "Applying..."
              : `Apply to Week (${selectedItems.length})`}
          </button>
        </div>
      </div>
    </div>
  );
}
