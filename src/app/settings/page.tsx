"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarDays,
  Download,
  KeyRound,
  Plus,
  RotateCcw,
  Store,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { formatCents, parseWeekStartDay, type WeekStartDay } from "@/lib/format";
import { normalizeUnit } from "@/lib/pricing/units";
import { getCatalogPricePerLbCents } from "@/lib/receipts/pricing";
import { useApp } from "@/components/providers/AppProvider";
import { BackupRestoreCard } from "@/components/settings/BackupRestoreCard";
import { NumericInput } from "@/components/ui/NumericInput";

interface StoreAisle {
  id: string;
  code: string;
  name: string;
  aisleNumber: string | null;
  sortOrder: number;
}

interface StoreItemRow {
  id: string;
  aisleId: string;
  displayName: string;
  productName: string;
  packageLabel: string;
  packageQty: number;
  packageUnit: string;
  priceCents: number;
  receiptAliases: string[];
}

interface BundledTemplate {
  filename: string;
  slug: string;
  name: string;
  location: string;
  itemCount: number;
}

export default function SettingsPage() {
  const { users, aiStatus, weekStartDay, refreshContext, notify } = useApp();

  const [activeStore, setActiveStore] = useState<{
    id: string;
    name: string;
    location: string;
  } | null>(null);
  const [aisles, setAisles] = useState<StoreAisle[]>([]);
  const [items, setItems] = useState<StoreItemRow[]>([]);
  const [bundled, setBundled] = useState<BundledTemplate[]>([]);
  const [itemSearch, setItemSearch] = useState("");

  // AI settings
  const [geminiKey, setGeminiKey] = useState("");
  const [geminiModel, setGeminiModel] = useState("gemini-2.5-flash");
  const [aiMode, setAiMode] = useState<"gemini" | "mock">("gemini");
  const [selectedWeekStart, setSelectedWeekStart] = useState<WeekStartDay>(weekStartDay);

  // Household member add form
  const [memberName, setMemberName] = useState("");
  const [memberEmoji, setMemberEmoji] = useState("🍽️");
  const [memberRole, setMemberRole] = useState<"leader" | "member">("member");

  const [confirmFresh, setConfirmFresh] = useState(false);

  const loadStores = useCallback(async () => {
    const res = await fetch("/api/stores", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setActiveStore(json.activeStore);
      setAisles(json.aisles ?? []);
      setItems(json.items ?? []);
      setBundled(json.bundledTemplates ?? []);
    }
  }, []);

  useEffect(() => {
    loadStores();
    if (aiStatus) {
      setGeminiModel(aiStatus.model);
      setAiMode(aiStatus.isMock && aiStatus.keySource === "none" ? "mock" : aiStatus.providerId);
    }
  }, [loadStores, aiStatus]);

  useEffect(() => {
    setSelectedWeekStart(weekStartDay);
  }, [weekStartDay]);

  const moveAisle = async (index: number, delta: -1 | 1) => {
    if (!activeStore) return;
    const target = index + delta;
    if (target < 0 || target >= aisles.length) return;
    const next = [...aisles];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    const reindexed = next.map((a, idx) => ({ ...a, sortOrder: (idx + 1) * 10 }));
    setAisles(reindexed);

    await fetch(`/api/stores/${activeStore.id}/aisles`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aisles: reindexed.map((a) => ({
          id: a.id,
          aisleNumber: a.aisleNumber,
          sortOrder: a.sortOrder,
        })),
      }),
    });
    notify("Updated walking-path aisle order");
  };

  const saveAisleNumber = async (aisle: StoreAisle, aisleNumber: string) => {
    if (!activeStore) return;
    await fetch(`/api/stores/${activeStore.id}/aisles`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aisles: [{ id: aisle.id, aisleNumber, sortOrder: aisle.sortOrder }],
      }),
    });
    notify(`Updated ${aisle.name} aisle label`);
  };

  const updateCatalogPrice = async (itemId: string, cents: number) => {
    if (!activeStore) return;
    if (!Number.isFinite(cents) || cents < 0) return;
    const res = await fetch(`/api/stores/${activeStore.id}/items/${itemId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ priceCents: cents }),
    });
    if (res.ok) {
      notify("Updated store item price");
      await loadStores();
    }
  };

  const updateCatalogPerLbPrice = async (itemId: string, cents: number) => {
    if (!activeStore) return;
    if (!Number.isFinite(cents) || cents < 0) return;
    const res = await fetch(`/api/stores/${activeStore.id}/items/${itemId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pricePerLbCents: cents }),
    });
    if (res.ok) {
      notify("Updated store item price");
      await loadStores();
    }
  };

  const handleImportBundled = async (slug: string) => {
    const res = await fetch("/api/stores/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundledSlug: slug, setPrimary: true }),
    });
    if (res.ok) {
      notify(`Loaded store template "${slug}"`);
      await loadStores();
      await refreshContext();
    }
  };

  const handleUploadStoreJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await fetch("/api/stores/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template: parsed, setPrimary: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Invalid store JSON");
      notify(`Imported ${json.imported.name} (${json.imported.itemCount} items)`);
      await loadStores();
      await refreshContext();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to import JSON", "error");
    }
  };

  const handleSaveAiSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        geminiApiKey: geminiKey.trim() || undefined,
        geminiModel: geminiModel.trim() || "gemini-2.5-flash",
        aiProvider: aiMode,
      }),
    });
    if (res.ok) {
      setGeminiKey("");
      notify("Saved AI provider settings");
      await refreshContext();
    }
  };

  const handleClearGeminiKey = async () => {
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clearGeminiApiKey: true, aiProvider: "mock" }),
    });
    if (res.ok) {
      notify("Cleared saved Gemini API key (using env/Mock fallback)", "info");
      await refreshContext();
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberName.trim()) return;
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: memberName.trim(),
        avatarEmoji: memberEmoji || "🍽️",
        role: memberRole,
      }),
    });
    if (res.ok) {
      setMemberName("");
      notify("Added household member");
      await refreshContext();
    }
  };

  const handleDeleteMember = async (id: string) => {
    const res = await fetch(`/api/users/${id}`, { method: "DELETE" });
    if (res.ok) {
      notify("Removed member", "info");
      await refreshContext();
    } else {
      const json = await res.json();
      notify(json.error || "Cannot remove member", "error");
    }
  };

  const handleStartFresh = async () => {
    const res = await fetch("/api/settings/start-fresh", { method: "POST" });
    if (res.ok) {
      setConfirmFresh(false);
      notify("Demo data cleared — ready for your household!", "info");
      await refreshContext();
    }
  };

  const handleWeekStartChange = async (nextVal: string) => {
    const nextDay = parseWeekStartDay(nextVal, 1);
    setSelectedWeekStart(nextDay);
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weekStartDay: nextDay }),
    });
    if (res.ok) {
      notify(`Meal plan week now starts on ${nextDay === 0 ? "Sunday" : "Monday"}`);
      await refreshContext();
    } else {
      notify("Failed to update week start day", "error");
      setSelectedWeekStart(weekStartDay);
    }
  };

  const filteredItems = items
    .filter((i) =>
      itemSearch.trim()
        ? i.displayName.toLowerCase().includes(itemSearch.trim().toLowerCase()) ||
          i.productName.toLowerCase().includes(itemSearch.trim().toLowerCase())
        : true
    )
    .slice(0, 25);

  return (
    <div className="space-y-5">
      {/* Meal Plan Preferences */}
      <section
        id="meal-plan"
        className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm space-y-3"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-base font-bold">
              <CalendarDays className="h-5 w-5 text-emerald-600" />
              Meal Plan Schedule
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Choose which day begins your weekly meal plan and shopping cycle.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--bg-subtle)] px-3.5 py-2.5">
          <label
            htmlFor="week-start-day-select"
            className="text-sm font-semibold"
          >
            Meal Plan Week Starts On
          </label>
          <select
            id="week-start-day-select"
            data-testid="week-start-day-select"
            aria-label="Meal Plan Week Starts On"
            value={String(selectedWeekStart)}
            onChange={(e) => handleWeekStartChange(e.target.value)}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-semibold"
          >
            <option value="1">Monday</option>
            <option value="0">Sunday</option>
          </select>
        </div>
      </section>

      {/* Store Architecture Section */}
      <section
        id="store"
        className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm space-y-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-base font-bold">
              <Store className="h-5 w-5 text-emerald-600" />
              Store Layout & Catalog
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Active: <strong>{activeStore?.name}</strong> ({activeStore?.location})
            </p>
          </div>
          {activeStore && (
            <a
              href={`/api/stores/${activeStore.id}/export`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold hover:border-emerald-500/40"
            >
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </a>
          )}
        </div>

        {/* Bundled Templates & Custom JSON Importer */}
        <div className="flex flex-wrap items-center gap-2">
          {bundled.map((tpl) => (
            <button
              key={tpl.slug}
              type="button"
              onClick={() => handleImportBundled(tpl.slug)}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold hover:border-emerald-500"
            >
              Re-import {tpl.name} ({tpl.itemCount} items)
            </button>
          ))}
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700">
            <Upload className="h-3.5 w-3.5" />
            Import Store JSON
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleUploadStoreJson}
              className="hidden"
            />
          </label>
        </div>

        {/* Walking-Path Aisle Customizer */}
        <div className="space-y-1.5">
          <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            Walking-Path Aisles ({aisles.length})
          </div>
          <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {aisles.map((aisle, idx) => (
              <div
                key={aisle.id}
                className="flex items-center gap-2 rounded-xl bg-[var(--bg-subtle)] px-3 py-1.5 text-xs"
              >
                <span className="min-w-0 flex-1 truncate font-semibold">
                  {aisle.name}
                </span>
                <input
                  defaultValue={aisle.aisleNumber ?? ""}
                  onBlur={(e) => saveAisleNumber(aisle, e.target.value)}
                  placeholder="Aisle #"
                  className="w-24 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={() => moveAisle(idx, -1)}
                  disabled={idx === 0}
                  aria-label="Move aisle up"
                  className="rounded p-1 hover:bg-[var(--bg-surface)] disabled:opacity-30"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveAisle(idx, 1)}
                  disabled={idx === aisles.length - 1}
                  aria-label="Move aisle down"
                  className="rounded p-1 hover:bg-[var(--bg-surface)] disabled:opacity-30"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Store Catalog Quick Price Editor */}
        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Catalog Prices ({items.length} items)
            </span>
            <input
              value={itemSearch}
              onChange={(e) => setItemSearch(e.target.value)}
              placeholder="Filter catalog..."
              className="w-40 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-xs"
            />
          </div>

          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {filteredItems.map((item) => {
              const isLbPack = normalizeUnit(item.packageUnit) === "lb";
              const perLbCents = isLbPack
                ? getCatalogPricePerLbCents(
                    item.priceCents,
                    item.packageQty,
                    item.packageUnit
                  )
                : null;
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{item.productName}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {item.packageLabel}
                      {perLbCents !== null ? ` · ${formatCents(perLbCents)}/lb` : ""}
                      {item.receiptAliases.length > 0
                        ? ` · Aliases: ${item.receiptAliases.join(", ")}`
                        : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isLbPack && item.packageQty !== 1 && perLbCents !== null && (
                      <div className="flex items-center gap-1">
                        <CatalogPriceInput
                          key={`perlb-${item.id}-${item.priceCents}`}
                          ariaLabel={`Price per lb for ${item.productName}`}
                          priceCents={perLbCents}
                          onCommitCents={(cents) => updateCatalogPerLbPrice(item.id, cents)}
                        />
                        <span className="text-[11px] text-[var(--text-secondary)]">/lb</span>
                      </div>
                    )}
                    <span className="font-bold tabular-nums">
                      {formatCents(item.priceCents)}
                    </span>
                    <CatalogPriceInput
                      key={`pack-${item.id}-${item.priceCents}`}
                      ariaLabel={`Price for ${item.productName}`}
                      priceCents={item.priceCents}
                      onCommitCents={(cents) => updateCatalogPrice(item.id, cents)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* AI Provider (BYOK Gemini + Mock Mode) */}
      <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-base font-bold">
            <KeyRound className="h-5 w-5 text-emerald-600" />
            AI Provider (BYOK Gemini)
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
              aiStatus?.isMock
                ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200"
                : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
            }`}
          >
            {aiStatus?.isMock ? "Mock AI Active" : "Gemini Active"}
          </span>
        </div>

        <p className="text-xs text-[var(--text-secondary)]">
          Source: <strong>{aiStatus?.keySource ?? "none"}</strong>
          {aiStatus?.maskedKey ? ` (${aiStatus.maskedKey})` : " — running deterministic Mock Mode without API charges."}
        </p>

        <form onSubmit={handleSaveAiSettings} className="space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Gemini API Key (saved server-side)
              </label>
              <input
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="AIza..."
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Mode / Model
              </label>
              <div className="flex gap-1.5">
                <select
                  value={aiMode}
                  onChange={(e) => setAiMode(e.target.value as "gemini" | "mock")}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-2 text-xs"
                >
                  <option value="gemini">Gemini API</option>
                  <option value="mock">Mock Mode</option>
                </select>
                <input
                  value={geminiModel}
                  onChange={(e) => setGeminiModel(e.target.value)}
                  className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-2 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white"
            >
              Save AI Settings
            </button>
            {aiStatus?.keySource === "settings" && (
              <button
                type="button"
                onClick={handleClearGeminiKey}
                className="rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-xs font-semibold"
              >
                Clear Saved Key
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Household Members */}
      <section
        id="household"
        className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm space-y-3"
      >
        <div className="flex items-center gap-2 text-base font-bold">
          <Users className="h-5 w-5 text-emerald-600" />
          Household Members
        </div>

        <div className="space-y-2">
          {users.map((u) => (
            <div
              key={u.id}
              className="flex items-center justify-between rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-sm"
            >
              <span className="flex items-center gap-2 font-semibold">
                <span>{u.avatarEmoji}</span>
                <span>{u.name}</span>
                <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] uppercase text-[var(--text-secondary)]">
                  {u.role}
                </span>
              </span>
              {users.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleDeleteMember(u.id)}
                  aria-label={`Remove ${u.name}`}
                  className="text-[var(--text-secondary)] hover:text-rose-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>

        <form onSubmit={handleAddMember} className="flex gap-2">
          <input
            value={memberEmoji}
            onChange={(e) => setMemberEmoji(e.target.value)}
            aria-label="Emoji"
            className="w-12 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-2 text-center text-sm"
          />
          <input
            value={memberName}
            onChange={(e) => setMemberName(e.target.value)}
            placeholder="New member name..."
            className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
          />
          <select
            value={memberRole}
            onChange={(e) => setMemberRole(e.target.value as "leader" | "member")}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-2 text-xs"
          >
            <option value="member">Member</option>
            <option value="leader">Leader</option>
          </select>
          <button
            type="submit"
            className="rounded-xl bg-slate-900 px-3 py-2 text-white dark:bg-slate-100 dark:text-slate-900"
          >
            <Plus className="h-4 w-4" />
          </button>
        </form>
      </section>

      {/* Full Configuration Backup & Restore */}
      <BackupRestoreCard
        onRestored={async () => {
          await loadStores();
          await refreshContext();
        }}
      />

      {/* Clear Demo Data / Start Fresh */}
      <section className="rounded-3xl border border-rose-500/30 bg-[var(--bg-surface)] p-4 shadow-sm space-y-2.5">
        <div className="flex items-center gap-2 text-sm font-bold text-rose-600 dark:text-rose-400">
          <AlertTriangle className="h-4 w-4" />
          Data Management
        </div>
        <p className="text-xs text-[var(--text-secondary)]">
          Wipe starter demo recipes, meal plans, pantry items, trips, and sample profiles
          while keeping your active store layout and prices intact.
        </p>

        {!confirmFresh ? (
          <button
            type="button"
            onClick={() => setConfirmFresh(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 px-3.5 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Clear Demo Data / Start Fresh
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleStartFresh}
              className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white"
            >
              Confirm Wipe Demo Data
            </button>
            <button
              type="button"
              onClick={() => setConfirmFresh(false)}
              className="rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function CatalogPriceInput({
  ariaLabel,
  priceCents,
  onCommitCents,
}: {
  ariaLabel: string;
  priceCents: number;
  onCommitCents: (cents: number) => void;
}) {
  const persisted = (priceCents / 100).toFixed(2);
  const [draft, setDraft] = useState(persisted);

  useEffect(() => {
    setDraft(persisted);
  }, [persisted]);

  return (
    <NumericInput
      mode="decimal"
      min={0}
      formatDecimals={2}
      value={draft}
      onValueChange={setDraft}
      revertOnInvalidBlur={persisted}
      onCommitValue={(val) => {
        if (val === null) return;
        const nextCents = Math.round(val * 100);
        if (nextCents !== priceCents) {
          onCommitCents(nextCents);
        }
      }}
      aria-label={ariaLabel}
      className="w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-right text-xs tabular-nums"
    />
  );
}
