"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calendar, Copy, Plus, RotateCcw, Star, TrendingUp } from "lucide-react";
import {
  formatCents,
  formatShortDate,
  getOrderedDayNamesForWeekStartDate,
  getWeekStartIso,
} from "@/lib/format";
import { parseDollarsToCents } from "@/lib/numeric-input";
import { useApp } from "@/components/providers/AppProvider";
import { NumericInput } from "@/components/ui/NumericInput";

interface HistoryPlan {
  id: string;
  weekStartDate: string;
  title: string;
  estimatedCheckoutCents: number;
  entries: Array<{
    id: string;
    recipeId: string;
    recipeTitle: string;
    dayOfWeek: number;
    cookedAt: string | null;
  }>;
}

interface HistoryTrip {
  id: string;
  storeName: string;
  tripDate: string;
  estimatedTotalCents: number | null;
  actualTotalCents: number;
  entryMethod: string;
  items: Array<{ id: string; rawReceiptLabel: string; priceCents: number }>;
}

interface RecipeInsight {
  id: string;
  title: string;
  averageStars: number | null;
  ratingCount: number;
  wouldMakeAgainPct: number | null;
  cookCount: number;
  lastCookedAt: string | null;
  estimatedCheckoutCents: number;
}

type HistoryTab = "plans" | "spend" | "insights";
type InsightSort = "rating" | "cooked" | "recent" | "cheapest";

export default function HistoryPage() {
  const router = useRouter();
  const { activeUser, weekStartDay, notify } = useApp();
  const [tab, setTab] = useState<HistoryTab>("plans");
  const [insightSort, setInsightSort] = useState<InsightSort>("rating");

  const [plans, setPlans] = useState<HistoryPlan[]>([]);
  const [trips, setTrips] = useState<HistoryTrip[]>([]);
  const [chartTrips, setChartTrips] = useState<HistoryTrip[]>([]);
  const [insights, setInsights] = useState<RecipeInsight[]>([]);

  const [manualOpen, setManualOpen] = useState(false);
  const [manualDate, setManualDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [manualActual, setManualActual] = useState("");
  const [manualEst, setManualEst] = useState("");

  const loadHistory = useCallback(async () => {
    const res = await fetch("/api/history", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setPlans(json.plans ?? []);
      setTrips(json.trips ?? []);
      setChartTrips(json.chartTrips ?? []);
      setInsights(json.recipeInsights ?? []);
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const handleCopyWeek = async (planId: string, onlyEntryId?: string) => {
    const currentWeekStart = getWeekStartIso(weekStartDay, 0);
    const res = await fetch(`/api/meal-plans/${planId}/copy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetWeekStartDate: currentWeekStart,
        onlyEntryId,
      }),
    });
    if (res.ok) {
      notify(onlyEntryId ? "Meal added to current week" : "Copied week to current plan");
      router.push("/plan");
    }
  };

  const actualResult = parseDollarsToCents(manualActual);
  const estResult = parseDollarsToCents(manualEst, { allowEmpty: true });

  const handleLogManualTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actualResult.valid || actualResult.cents === null || !estResult.valid) {
      notify("Please enter valid trip amounts.", "error");
      return;
    }
    const actualCents = actualResult.cents;
    const estCents = estResult.cents;

    const res = await fetch("/api/trips", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tripDate: manualDate,
        actualTotalCents: actualCents,
        estimatedTotalCents: estCents,
        entryMethod: "manual",
        userId: activeUser?.id,
      }),
    });
    if (res.ok) {
      notify("Logged grocery trip");
      setManualOpen(false);
      setManualActual("");
      setManualEst("");
      await loadHistory();
    }
  };

  const sortedInsights = [...insights].sort((a, b) => {
    if (insightSort === "rating") {
      return (b.averageStars ?? 0) - (a.averageStars ?? 0);
    }
    if (insightSort === "cooked") {
      return b.cookCount - a.cookCount;
    }
    if (insightSort === "recent") {
      return (b.lastCookedAt ?? "").localeCompare(a.lastCookedAt ?? "");
    }
    return a.estimatedCheckoutCents - b.estimatedCheckoutCents;
  });

  const maxChartCents = Math.max(
    1000,
    ...chartTrips.flatMap((t) => [t.actualTotalCents, t.estimatedTotalCents ?? 0])
  );

  const totalSpent = trips.reduce((s, t) => s + t.actualTotalCents, 0);

  return (
    <div className="space-y-4">
      {/* Sub-Navigation */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-xs font-bold">
        {(
          [
            ["plans", "Past Plans"],
            ["spend", "Spend & Trips"],
            ["insights", "Recipe Insights"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-xl py-2 transition ${
              tab === id
                ? "bg-emerald-600 text-white shadow-xs"
                : "text-[var(--text-secondary)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 1. Past Meal Plans */}
      {tab === "plans" && (
        <div className="space-y-3">
          {plans.map((plan) => (
            <section
              key={plan.id}
              className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-xs space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-bold">
                    <Calendar className="h-4 w-4 text-emerald-600" />
                    Week of {formatShortDate(plan.weekStartDate)}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                    {plan.entries.length} meals · Est. {formatCents(plan.estimatedCheckoutCents)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyWeek(plan.id)}
                  disabled={plan.entries.length === 0}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold hover:border-emerald-500/40 disabled:opacity-40"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy Week
                </button>
              </div>

              {plan.entries.length > 0 && (() => {
                const dayLabels = getOrderedDayNamesForWeekStartDate(plan.weekStartDate);
                return (
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {plan.entries.map((e) => (
                      <div
                        key={e.id}
                        className="flex items-center justify-between gap-2 py-2 text-sm"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                            {dayLabels[e.dayOfWeek] ?? "Day"}
                          </span>
                          <Link
                            href={`/recipes/${e.recipeId}`}
                            className="min-w-0 truncate font-medium hover:text-emerald-600"
                          >
                            {e.recipeTitle}
                          </Link>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyWeek(plan.id, e.id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Re-run Meal
                        </button>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </section>
          ))}
        </div>
      )}

      {/* 2. Spend & Trips */}
      {tab === "spend" && (
        <div className="space-y-4">
          <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Total Recorded Spend
                </div>
                <div className="text-2xl font-extrabold tabular-nums">
                  {formatCents(totalSpent)}
                </div>
                <div className="text-xs text-[var(--text-secondary)]">
                  Across {trips.length} {trips.length === 1 ? "trip" : "trips"}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setManualOpen((v) => !v)}
                className="flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Log Trip
              </button>
            </div>

            {manualOpen && (
              <form
                onSubmit={handleLogManualTrip}
                className="grid grid-cols-3 gap-2 rounded-2xl bg-[var(--bg-subtle)] p-3"
              >
                <input
                  type="date"
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs"
                  required
                />
                <NumericInput
                  mode="decimal"
                  min={0}
                  allowEmpty
                  formatDecimals={2}
                  placeholder="Est ($)"
                  aria-label="Estimated spend ($)"
                  value={manualEst}
                  onValueChange={setManualEst}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs tabular-nums"
                />
                <div className="flex gap-1">
                  <NumericInput
                    mode="decimal"
                    min={0}
                    formatDecimals={2}
                    placeholder="Paid ($)"
                    aria-label="Actual paid ($)"
                    value={manualActual}
                    onValueChange={setManualActual}
                    className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs tabular-nums"
                    required
                  />
                  <button
                    type="submit"
                    disabled={!actualResult.valid || !estResult.valid}
                    className="rounded-xl bg-emerald-600 px-2.5 text-xs font-bold text-white disabled:opacity-50"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}

            {/* Estimated vs Actual SVG Bar Chart */}
            {chartTrips.length > 0 && (
              <div>
                <div className="mb-2 flex items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span className="flex items-center gap-1 font-semibold">
                    <TrendingUp className="h-3.5 w-3.5 text-emerald-600" />
                    Estimated vs. Actual Spend
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-slate-400" /> Est
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" /> Actual
                    </span>
                  </span>
                </div>
                <svg viewBox="0 0 320 110" className="w-full overflow-visible">
                  {chartTrips.slice(-6).map((t, idx, arr) => {
                    const slotWidth = 300 / Math.max(1, arr.length);
                    const xBase = 10 + idx * slotWidth + slotWidth * 0.2;
                    const barW = Math.min(18, slotWidth * 0.28);
                    const estH = t.estimatedTotalCents
                      ? Math.max(4, (t.estimatedTotalCents / maxChartCents) * 78)
                      : 0;
                    const actH = Math.max(4, (t.actualTotalCents / maxChartCents) * 78);
                    return (
                      <g key={t.id}>
                        {estH > 0 && (
                          <rect
                            x={xBase}
                            y={86 - estH}
                            width={barW}
                            height={estH}
                            rx={3}
                            className="fill-slate-400/70"
                          />
                        )}
                        <rect
                          x={xBase + barW + 3}
                          y={86 - actH}
                          width={barW}
                          height={actH}
                          rx={3}
                          className="fill-emerald-500"
                        />
                        <text
                          x={xBase + barW}
                          y={102}
                          textAnchor="middle"
                          className="fill-current text-[9px] opacity-65"
                        >
                          {formatShortDate(t.tripDate)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </section>

          <div className="space-y-2.5">
            {trips.map((trip) => {
              const variance =
                trip.estimatedTotalCents !== null
                  ? trip.actualTotalCents - trip.estimatedTotalCents
                  : null;
              return (
                <div
                  key={trip.id}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-xs"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-sm font-bold">{trip.storeName}</div>
                      <div className="text-xs text-[var(--text-secondary)]">
                        {formatShortDate(trip.tripDate)} ·{" "}
                        {trip.entryMethod === "receipt_scan" ? "Receipt Scan" : "Manual"}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-base font-extrabold tabular-nums">
                        {formatCents(trip.actualTotalCents)}
                      </div>
                      {variance !== null && (
                        <div
                          className={`text-[11px] font-semibold tabular-nums ${
                            variance <= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {variance <= 0
                            ? `${formatCents(Math.abs(variance))} under est.`
                            : `${formatCents(variance)} over est.`}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Recipe Insights */}
      {tab === "insights" && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5 text-xs">
            {(
              [
                ["rating", "Highest Rated"],
                ["cooked", "Most Cooked"],
                ["recent", "Last Cooked"],
                ["cheapest", "Lowest Checkout Cost"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setInsightSort(key)}
                className={`rounded-full px-3 py-1 font-semibold ${
                  insightSort === key
                    ? "bg-emerald-600 text-white"
                    : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="space-y-2.5">
            {sortedInsights.map((item) => (
              <Link
                key={item.id}
                href={`/recipes/${item.id}`}
                className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 shadow-xs hover:border-emerald-500/40"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold">{item.title}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                      {item.averageStars !== null
                        ? `${item.averageStars} (${item.ratingCount})`
                        : "Unrated"}
                    </span>
                    <span>· Cooked {item.cookCount}×</span>
                    <span>· Last: {formatShortDate(item.lastCookedAt)}</span>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-sm font-extrabold text-emerald-600 tabular-nums dark:text-emerald-400">
                    {formatCents(item.estimatedCheckoutCents)}
                  </div>
                  <div className="text-[10px] text-[var(--text-secondary)]">checkout</div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
