"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  CalendarPlus,
  Check,
  Clock,
  Pencil,
  Star,
  Tag,
  ThumbsUp,
} from "lucide-react";
import { formatCents, getMondayIso } from "@/lib/format";
import { parseNumericDraft } from "@/lib/numeric-input";
import type { MealPlanPricingResult } from "@/lib/pricing/types";
import { scaleRecipeIngredients } from "@/lib/recipes/scaling";
import {
  groupIngredientsBySection,
  orderIngredientsBySection,
} from "@/lib/recipes/sections";
import {
  IngredientSectionEditor,
  makeIngredientClientId,
  type EditableRecipeIngredient,
} from "@/components/recipes/IngredientSectionEditor";
import { useApp } from "@/components/providers/AppProvider";
import { QuickAddStoreItemModal } from "@/components/stores/QuickAddStoreItemModal";
import { QuantityStepper } from "@/components/ui/QuantityStepper";

interface RatingBreakdown {
  id: string;
  userId: string;
  userName: string;
  avatarEmoji: string;
  stars: number;
  wouldMakeAgain: boolean;
  notes: string | null;
}

interface RecipeDetailResponse {
  storeId: string;
  recipe: {
    id: string;
    title: string;
    description: string;
    servings: number;
    prepTimeMinutes: number | null;
    cookTimeMinutes: number | null;
    sourceUrl: string | null;
    instructions: string[];
    tags: string[];
    ingredients: Array<{
      id: string;
      rawText: string;
      canonicalNameFallback: string;
      canonicalIngredientId: string | null;
      quantity: number | null;
      unit: string | null;
      prepNote: string | null;
      section: string | null;
      isOptional: number;
    }>;
    pricing: MealPlanPricingResult;
    ratings: {
      averageStars: number | null;
      ratingCount: number;
      wouldMakeAgainPct: number | null;
      breakdown: RatingBreakdown[];
    };
  };
}

function RecipeDetailContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { activeUser, notify } = useApp();

  const servingsQueryParam = searchParams.get("servings");
  const initialUrlServings = useMemo(() => {
    if (!servingsQueryParam) return null;
    const parsed = parseNumericDraft(servingsQueryParam, { mode: "integer", min: 1 });
    return parsed.valid ? parsed.value : null;
  }, [servingsQueryParam]);

  const [data, setData] = useState<RecipeDetailResponse | null>(null);
  const [targetServingsInput, setTargetServingsInput] = useState("");
  const initializedRecipeIdRef = useRef<string | null>(null);
  const [scaledPricing, setScaledPricing] = useState<{
    servings: number;
    pricing: MealPlanPricingResult;
  } | null>(null);
  const [pricingRefreshTick, setPricingRefreshTick] = useState(0);
  const [savingScaled, setSavingScaled] = useState(false);

  const [stars, setStars] = useState(5);
  const [wouldMakeAgain, setWouldMakeAgain] = useState(true);
  const [notes, setNotes] = useState("");
  const [savingRating, setSavingRating] = useState(false);

  const [quickPriceTarget, setQuickPriceTarget] = useState<{
    canonicalName: string;
    displayName: string;
  } | null>(null);

  const [isEditingIngredients, setIsEditingIngredients] = useState(false);
  const [editingIngredients, setEditingIngredients] = useState<
    EditableRecipeIngredient[]
  >([]);
  const [savingIngredients, setSavingIngredients] = useState(false);

  const loadDetail = useCallback(async () => {
    const res = await fetch(`/api/recipes/${params.id}`, { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as RecipeDetailResponse;
      setData(json);
      if (initializedRecipeIdRef.current !== json.recipe.id) {
        initializedRecipeIdRef.current = json.recipe.id;
        setTargetServingsInput(
          String(initialUrlServings ?? json.recipe.servings)
        );
      }
      setPricingRefreshTick((t) => t + 1);
    }
  }, [params.id, initialUrlServings]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const targetServingsParsed = parseNumericDraft(targetServingsInput, {
    mode: "integer",
    min: 1,
  });
  const baseServings = data?.recipe.servings ?? 4;
  const targetServings =
    targetServingsParsed.valid && targetServingsParsed.value !== null
      ? targetServingsParsed.value
      : baseServings;
  const isScaled = Boolean(
    data &&
      targetServingsParsed.valid &&
      targetServingsParsed.value !== null &&
      targetServingsParsed.value !== data.recipe.servings
  );

  // Fetch scaled pricing when target servings differs from saved recipe servings
  useEffect(() => {
    if (!data || !isScaled) {
      setScaledPricing(null);
      return;
    }

    const controller = new AbortController();
    fetch(`/api/recipes/${data.recipe.id}?servings=${targetServings}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: RecipeDetailResponse | null) => {
        if (json && !controller.signal.aborted) {
          setScaledPricing({
            servings: targetServings,
            pricing: json.recipe.pricing,
          });
        }
      })
      .catch(() => {
        // Ignore aborted or offline fetches; base pricing remains visible
      });

    return () => controller.abort();
  }, [data, isScaled, targetServings, pricingRefreshTick]);

  // Sync active user's existing rating into editor whenever activeUser or data changes
  useEffect(() => {
    if (!data || !activeUser) return;
    const mine = data.recipe.ratings.breakdown.find(
      (r) => r.userId === activeUser.id
    );
    if (mine) {
      setStars(mine.stars);
      setWouldMakeAgain(mine.wouldMakeAgain);
      setNotes(mine.notes ?? "");
    } else {
      setStars(5);
      setWouldMakeAgain(true);
      setNotes("");
    }
  }, [data, activeUser]);

  const handleSaveRating = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser || !data) return;
    setSavingRating(true);
    try {
      const res = await fetch(`/api/recipes/${data.recipe.id}/ratings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: activeUser.id,
          stars,
          wouldMakeAgain,
          notes: notes.trim() || null,
        }),
      });
      if (!res.ok) throw new Error("Failed to save rating");
      notify(`Saved ${activeUser.name}'s rating`);
      await loadDetail();
    } catch {
      notify("Failed to save rating", "error");
    } finally {
      setSavingRating(false);
    }
  };

  const handleAddToCurrentWeek = async () => {
    if (!data || !targetServingsParsed.valid || targetServingsParsed.value === null) return;
    const week = getMondayIso(0);
    const planRes = await fetch(`/api/meal-plans?week=${week}`, { cache: "no-store" });
    const planJson = await planRes.json();
    const servingsOverride =
      targetServingsParsed.value !== data.recipe.servings
        ? targetServingsParsed.value
        : null;
    const res = await fetch(`/api/meal-plans/${planJson.plan.id}/entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipeId: data.recipe.id,
        dayOfWeek: 0,
        mealSlot: "dinner",
        servingsOverride,
      }),
    });
    if (res.ok) {
      notify(
        servingsOverride
          ? `Added "${data.recipe.title}" (${servingsOverride} servings) to this week's plan`
          : `Added "${data.recipe.title}" to this week's plan`
      );
      router.push("/plan");
    }
  };

  const handleSaveScaledRecipe = async () => {
    if (!data || !targetServingsParsed.valid || targetServingsParsed.value === null) {
      return;
    }
    const nextServings = targetServingsParsed.value;
    if (nextServings === data.recipe.servings) return;

    setSavingScaled(true);
    try {
      const scaled = scaleRecipeIngredients(
        data.recipe.ingredients,
        data.recipe.servings,
        nextServings
      );
      const payloadIngredients = orderIngredientsBySection(scaled).map((ing) => ({
        id: ing.id,
        rawText: ing.rawText,
        canonicalName: ing.canonicalNameFallback || null,
        quantity: ing.quantity,
        unit: ing.unit,
        prepNote: ing.prepNote,
        section: ing.section,
        isOptional: ing.isOptional === 1,
      }));

      const res = await fetch(`/api/recipes/${data.recipe.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          servings: nextServings,
          ingredients: payloadIngredients,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save scaled recipe");

      setData(json as RecipeDetailResponse);
      setScaledPricing(null);
      setTargetServingsInput(String(json.recipe.servings));
      if (servingsQueryParam) {
        router.replace(`/recipes/${data.recipe.id}`);
      }
      notify(`Saved "${data.recipe.title}" as ${nextServings} servings`);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to save scaled recipe",
        "error"
      );
    } finally {
      setSavingScaled(false);
    }
  };

  const startEditingIngredients = () => {
    if (!data) return;
    setEditingIngredients(
      data.recipe.ingredients.map((ing) => ({
        clientId: makeIngredientClientId(),
        id: ing.id,
        rawText: ing.rawText,
        canonicalName: ing.canonicalNameFallback,
        quantity: ing.quantity,
        unit: ing.unit,
        prepNote: ing.prepNote,
        section: ing.section,
        isOptional: ing.isOptional === 1,
      }))
    );
    setIsEditingIngredients(true);
  };

  const handleSaveIngredients = async () => {
    if (!data) return;
    const valid = editingIngredients.filter((ing) => ing.rawText.trim().length > 0);
    if (valid.length === 0) {
      notify("Recipe must have at least one ingredient", "error");
      return;
    }

    setSavingIngredients(true);
    try {
      const ordered = orderIngredientsBySection(valid).map((ing) => ({
        id: ing.id,
        rawText: ing.rawText.trim(),
        canonicalName: ing.canonicalName.trim() || null,
        quantity: ing.quantity,
        unit: ing.unit,
        prepNote: ing.prepNote,
        section: ing.section,
        isOptional: ing.isOptional,
      }));

      const res = await fetch(`/api/recipes/${data.recipe.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ingredients: ordered }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update ingredients");

      setData(json as RecipeDetailResponse);
      setIsEditingIngredients(false);
      setPricingRefreshTick((t) => t + 1);
      notify("Saved ingredient sections");
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to save ingredients",
        "error"
      );
    } finally {
      setSavingIngredients(false);
    }
  };

  const displayedIngredients = useMemo(() => {
    if (!data) return [];
    if (!isScaled || isEditingIngredients) {
      return data.recipe.ingredients;
    }
    return scaleRecipeIngredients(
      data.recipe.ingredients,
      data.recipe.servings,
      targetServings
    );
  }, [data, isScaled, isEditingIngredients, targetServings]);

  if (!data) {
    return (
      <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
        Loading recipe...
      </div>
    );
  }

  const { recipe } = data;
  const pricing =
    isScaled && scaledPricing?.servings === targetServings
      ? scaledPricing.pricing
      : recipe.pricing;
  const { ratings } = recipe;

  return (
    <div className="space-y-4">
      <Link
        href="/recipes"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <ArrowLeft className="h-4 w-4" /> All Recipes
      </Link>

      {/* Hero Header */}
      <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-sm space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold">{recipe.title}</h1>
            {recipe.description && (
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                {recipe.description}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
          <span>{recipe.servings} servings (base)</span>
          {(recipe.prepTimeMinutes || recipe.cookTimeMinutes) && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              Prep {recipe.prepTimeMinutes ?? 0}m · Cook {recipe.cookTimeMinutes ?? 0}m
            </span>
          )}
          {ratings.averageStars !== null && (
            <span
              data-testid="household-rating-badge"
              className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
            >
              <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
              Household {ratings.averageStars} ({ratings.ratingCount})
            </span>
          )}
        </div>

        {/* Interactive Serving Scaler */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 px-3 py-2">
          <div className="flex items-center gap-2.5">
            <label
              htmlFor="recipe-detail-servings"
              className="text-xs font-semibold text-[var(--text-secondary)]"
            >
              Scale Servings
            </label>
            <QuantityStepper
              id="recipe-detail-servings"
              value={targetServingsInput}
              onValueChange={setTargetServingsInput}
              min={1}
              ariaLabel="Servings"
              disabled={isEditingIngredients}
              data-testid="recipe-detail-servings-stepper"
              className="w-28 bg-[var(--bg-surface)]"
            />
          </div>
          {isScaled ? (
            <div className="flex items-center gap-2 text-xs">
              <span
                data-testid="scaled-servings-indicator"
                className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
              >
                Scaled {recipe.servings} → {targetServings} (
                {Number((targetServings / recipe.servings).toFixed(2))}×)
              </span>
              <button
                type="button"
                onClick={() => setTargetServingsInput(String(recipe.servings))}
                data-testid="reset-servings-btn"
                className="font-semibold text-[var(--text-secondary)] underline hover:text-[var(--text-primary)]"
              >
                Reset
              </button>
            </div>
          ) : (
            <span className="text-xs text-[var(--text-secondary)]">
              Adjust to scale ingredients live
            </span>
          )}
        </div>

        {/* Dual Price Pill */}
        <div className="grid grid-cols-2 gap-2 rounded-2xl bg-[var(--bg-subtle)] p-3">
          <div>
            <div className="text-[11px] font-medium text-[var(--text-secondary)]">
              Est. Checkout (Missing Items)
            </div>
            <div className="text-lg font-extrabold text-emerald-600 tabular-nums dark:text-emerald-400">
              {formatCents(pricing.estimatedCheckoutCents)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-medium text-[var(--text-secondary)]">
              Per Serving (Amortized)
            </div>
            <div className="text-lg font-bold tabular-nums">
              {formatCents(pricing.perServingAmortizedCents)}
            </div>
          </div>
        </div>

        {pricing.unpricedItems.length > 0 && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-50/70 p-3 dark:bg-amber-950/30">
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-200">
              <Tag className="h-3.5 w-3.5" />+ {pricing.unpricedItems.length} unpriced{" "}
              {pricing.unpricedItems.length === 1 ? "ingredient" : "ingredients"}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {pricing.unpricedItems.map((u) => (
                <button
                  key={u.canonicalName}
                  type="button"
                  onClick={() =>
                    setQuickPriceTarget({
                      canonicalName: u.canonicalName,
                      displayName: u.displayName,
                    })
                  }
                  className="rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-600"
                >
                  + Price {u.displayName}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={handleAddToCurrentWeek}
            disabled={!targetServingsParsed.valid}
            data-testid="add-recipe-to-plan-btn"
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <CalendarPlus className="h-4 w-4" />
            {isScaled
              ? `Add to This Week's Plan (${targetServings} servings)`
              : "Add to This Week's Plan"}
          </button>
          {isScaled && !isEditingIngredients && (
            <button
              type="button"
              onClick={handleSaveScaledRecipe}
              disabled={savingScaled || !targetServingsParsed.valid}
              data-testid="save-scaled-recipe-btn"
              className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-600/40 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:bg-emerald-950/50 dark:text-emerald-200 dark:hover:bg-emerald-950/80"
            >
              {savingScaled
                ? "Saving..."
                : `Save as ${targetServings}-Serving Recipe`}
            </button>
          )}
        </div>
      </section>

      {/* Ingredients */}
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Ingredients
            </h2>
            {isScaled && !isEditingIngredients && (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                For {targetServings} servings
              </span>
            )}
          </div>
          {!isEditingIngredients && (
            <button
              type="button"
              onClick={startEditingIngredients}
              data-testid="edit-ingredients-btn"
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Pencil className="h-3 w-3" />
              Edit / Organize
            </button>
          )}
        </div>

        {isEditingIngredients ? (
          <div className="space-y-3">
            <IngredientSectionEditor
              ingredients={editingIngredients}
              onChange={setEditingIngredients}
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsEditingIngredients(false)}
                disabled={savingIngredients}
                className="rounded-xl border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveIngredients}
                disabled={savingIngredients}
                data-testid="save-ingredients-btn"
                className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {savingIngredients ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </div>
        ) : (
          (() => {
            const groups = groupIngredientsBySection(displayedIngredients);
            const hasSections = groups.some((g) => g.section !== null);

            if (!hasSections) {
              return (
                <ul
                  data-testid="recipe-ingredients-list"
                  className="divide-y divide-[var(--border-subtle)] text-sm"
                >
                  {displayedIngredients.map((ing) => (
                    <li key={ing.id} className="py-2">
                      {ing.rawText}
                    </li>
                  ))}
                </ul>
              );
            }

            return (
              <div className="space-y-3" data-testid="recipe-ingredients-list">
                {groups.map((group) => (
                  <div key={group.key || "__other"} className="space-y-1">
                    <h3
                      data-testid="ingredient-section-heading"
                      className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300"
                    >
                      {group.section ?? "Other Ingredients"}
                    </h3>
                    <ul className="divide-y divide-[var(--border-subtle)] rounded-xl bg-[var(--bg-subtle)]/50 px-3 text-sm">
                      {group.items.map(({ item: ing }) => (
                        <li key={ing.id} className="py-2">
                          {ing.rawText}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            );
          })()
        )}
      </section>

      {/* Instructions */}
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-xs">
        <h2 className="mb-2.5 text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">
          Instructions
        </h2>
        <ol className="space-y-3 text-sm">
          {recipe.instructions.map((step, idx) => (
            <li key={idx} className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                {idx + 1}
              </span>
              <span className="leading-relaxed">{step}</span>
            </li>
          ))}
        </ol>
      </section>

      {/* Per-Person & Household Ratings */}
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Household Ratings
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {ratings.averageStars !== null
                ? `Avg ${ratings.averageStars} / 5 · ${ratings.wouldMakeAgainPct}% would make again`
                : "No household ratings yet"}
            </p>
          </div>
        </div>

        {/* Individual Member Breakdown */}
        {ratings.breakdown.length > 0 && (
          <div className="space-y-2">
            {ratings.breakdown.map((r) => (
              <div
                key={r.id}
                className="rounded-xl bg-[var(--bg-subtle)] p-3 text-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <span>{r.avatarEmoji}</span>
                    <span>{r.userName}</span>
                  </span>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-bold text-amber-600 dark:text-amber-400">
                      {"★".repeat(r.stars)}
                      {"☆".repeat(5 - r.stars)}
                    </span>
                    {r.wouldMakeAgain && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                        <ThumbsUp className="h-2.5 w-2.5" /> Again
                      </span>
                    )}
                  </div>
                </div>
                {r.notes && (
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">{r.notes}</p>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Active Member Rating Form */}
        {activeUser && (
          <form
            onSubmit={handleSaveRating}
            className="rounded-2xl border border-emerald-500/25 bg-[var(--bg-subtle)] p-3.5 space-y-3"
          >
            <div className="text-xs font-bold">
              Rate as {activeUser.avatarEmoji} {activeUser.name}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-label={`Rate ${n} stars`}
                    onClick={() => setStars(n)}
                    className="p-1"
                  >
                    <Star
                      className={`h-6 w-6 ${
                        n <= stars
                          ? "fill-amber-400 text-amber-400"
                          : "text-slate-300 dark:text-slate-600"
                      }`}
                    />
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setWouldMakeAgain((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold ${
                  wouldMakeAgain
                    ? "bg-emerald-600 text-white"
                    : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                <Check className="h-3.5 w-3.5" />
                Would Make Again
              </button>
            </div>

            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={`Cooking notes or tweaks for ${activeUser.name}...`}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-xs"
            />

            <button
              type="submit"
              disabled={savingRating}
              data-testid="save-rating-btn"
              className="w-full rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {savingRating ? "Saving..." : `Save ${activeUser.name}'s Rating`}
            </button>
          </form>
        )}
      </section>

      {quickPriceTarget && (
        <QuickAddStoreItemModal
          open={true}
          storeId={data.storeId}
          initialCanonicalName={quickPriceTarget.canonicalName}
          initialDisplayName={quickPriceTarget.displayName}
          onClose={() => setQuickPriceTarget(null)}
          onSaved={loadDetail}
        />
      )}
    </div>
  );
}

export default function RecipeDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
          Loading recipe...
        </div>
      }
    >
      <RecipeDetailContent />
    </Suspense>
  );
}
