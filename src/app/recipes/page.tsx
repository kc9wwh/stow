"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Clock, Plus, Search, Star, Tag } from "lucide-react";
import { formatCents } from "@/lib/format";
import { RecipeImportModal } from "@/components/recipes/RecipeImportModal";

interface RecipeSummary {
  id: string;
  title: string;
  description: string;
  servings: number;
  prepTimeMinutes: number | null;
  cookTimeMinutes: number | null;
  tags: string[];
  estimatedCheckoutCents: number;
  perServingAmortizedCents: number;
  unpricedCount: number;
  ratings: {
    averageStars: number | null;
    ratingCount: number;
    wouldMakeAgainPct: number | null;
  };
}

export default function RecipesPage() {
  const [recipes, setRecipes] = useState<RecipeSummary[]>([]);
  const [search, setSearch] = useState("");
  const [importOpen, setImportOpen] = useState(false);

  const loadRecipes = useCallback(async () => {
    const res = await fetch("/api/recipes", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setRecipes(json.recipes ?? []);
    }
  }, []);

  useEffect(() => {
    loadRecipes();
  }, [loadRecipes]);

  const filtered = recipes.filter((r) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      r.title.toLowerCase().includes(q) ||
      r.tags.some((t) => t.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-4">
      <section className="flex items-center justify-between gap-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm">
        <div>
          <h1 className="text-lg font-bold">Recipes</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Costs reflect your current pantry stock & active store.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setImportOpen(true)}
          data-testid="open-recipe-import"
          className="flex shrink-0 items-center gap-1.5 rounded-2xl bg-emerald-600 px-3.5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" />
          Import / Add
        </button>
      </section>

      <div className="relative">
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-[var(--text-secondary)]" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search recipes or tags..."
          className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-2 pl-9 pr-3 text-sm"
        />
      </div>

      <div className="space-y-3">
        {filtered.map((r) => {
          const totalTime = (r.prepTimeMinutes ?? 0) + (r.cookTimeMinutes ?? 0);
          return (
            <Link
              key={r.id}
              href={`/recipes/${r.id}`}
              className="block rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-xs transition hover:border-emerald-500/40"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-bold">{r.title}</h2>
                  {r.description && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-[var(--text-secondary)]">
                      {r.description}
                    </p>
                  )}
                </div>

                <div className="shrink-0 text-right">
                  <div className="text-sm font-extrabold text-emerald-600 tabular-nums dark:text-emerald-400">
                    {formatCents(r.estimatedCheckoutCents)}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                    {formatCents(r.perServingAmortizedCents)}/srv
                  </div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                {r.ratings.averageStars !== null ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
                    <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                    {r.ratings.averageStars} ({r.ratings.ratingCount})
                  </span>
                ) : (
                  <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[var(--text-secondary)]">
                    Unrated
                  </span>
                )}

                {totalTime > 0 && (
                  <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                    <Clock className="h-3 w-3" /> {totalTime}m
                  </span>
                )}

                <span className="text-[var(--text-secondary)]">
                  · {r.servings} servings
                </span>

                {r.unpricedCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                    <Tag className="h-3 w-3" />+ {r.unpricedCount} unpriced
                  </span>
                )}
              </div>
            </Link>
          );
        })}
      </div>

      <RecipeImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSaved={loadRecipes}
      />
    </div>
  );
}
