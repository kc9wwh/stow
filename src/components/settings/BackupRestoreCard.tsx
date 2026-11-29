"use client";

import React, { useState } from "react";
import { CheckCircle2, Database, Download, Upload, X } from "lucide-react";
import { formatShortDate } from "@/lib/format";
import { useApp } from "@/components/providers/AppProvider";

interface PendingBackupPreview {
  filename: string;
  exportedAt: string;
  includesApiKey: boolean;
  counts: {
    stores: number;
    recipes: number;
    pantryItems: number;
    mealPlans: number;
    trips: number;
    users: number;
    uploads: number;
  };
  rawPayload: unknown;
}

export function BackupRestoreCard({
  onRestored,
}: {
  onRestored: () => Promise<void> | void;
}) {
  const { notify } = useApp();
  const [includeUploads, setIncludeUploads] = useState(true);
  const [includeApiKey, setIncludeApiKey] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [preview, setPreview] = useState<PendingBackupPreview | null>(null);

  const exportUrl = `/api/backup/export?includeUploads=${includeUploads ? "1" : "0"}&includeApiKey=${includeApiKey ? "1" : "0"}`;

  const handleSelectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const data = parsed?.data as Record<string, unknown[]> | undefined;
      const uploads = parsed?.uploads as Record<string, unknown> | undefined;

      if (
        typeof parsed?.backupVersion !== "string" ||
        !data ||
        !Array.isArray(data.stores)
      ) {
        throw new Error("This file does not look like a valid Stow backup JSON.");
      }

      setPreview({
        filename: file.name,
        exportedAt:
          typeof parsed.exportedAt === "string"
            ? parsed.exportedAt
            : new Date().toISOString(),
        includesApiKey: Boolean(parsed.includesApiKey),
        counts: {
          stores: data.stores?.length ?? 0,
          recipes: data.recipes?.length ?? 0,
          pantryItems: data.pantryItems?.length ?? 0,
          mealPlans: data.mealPlans?.length ?? 0,
          trips: data.groceryTrips?.length ?? 0,
          users: data.users?.length ?? 0,
          uploads: uploads ? Object.keys(uploads).length : 0,
        },
        rawPayload: parsed,
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to read backup file", "error");
    }
  };

  const handleConfirmRestore = async () => {
    if (!preview) return;
    setRestoring(true);
    try {
      const res = await fetch("/api/backup/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preview.rawPayload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Restore failed");

      setPreview(null);
      await onRestored();
      notify(
        `Restored ${json.counts.recipes} recipes, ${json.counts.pantryItems} pantry items, and ${json.counts.stores} store(s).`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to restore backup", "error");
    } finally {
      setRestoring(false);
    }
  };

  return (
    <section
      id="backup"
      className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm space-y-3"
    >
      <div className="flex items-center gap-2 text-base font-bold">
        <Database className="h-5 w-5 text-emerald-600" />
        Backup &amp; Restore (Dev ↔ Prod)
      </div>

      <p className="text-xs text-[var(--text-secondary)]">
        Export your complete Stow setup—stores, customized aisles &amp; prices, learned
        receipt aliases, household members, pantry, recipes, ratings, meal plans, and
        spend history—into a single portable JSON file.
      </p>

      <div className="space-y-1.5 rounded-2xl bg-[var(--bg-subtle)] p-3 text-xs">
        <label className="flex cursor-pointer items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={includeUploads}
            onChange={(e) => setIncludeUploads(e.target.checked)}
          />
          <span>Include uploaded recipe &amp; receipt photos</span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 font-medium">
          <input
            type="checkbox"
            checked={includeApiKey}
            onChange={(e) => setIncludeApiKey(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            Include saved Gemini API key{" "}
            <span className="font-normal text-[var(--text-secondary)]">
              (excluded by default for safety; target instance key is kept on restore)
            </span>
          </span>
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        <a
          href={exportUrl}
          data-testid="download-backup-btn"
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
        >
          <Download className="h-3.5 w-3.5" />
          Download Backup (.json)
        </a>

        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2 text-xs font-semibold hover:border-emerald-500/40">
          <Upload className="h-3.5 w-3.5" />
          Restore Backup (.json)
          <input
            type="file"
            accept=".json,application/json"
            onChange={handleSelectFile}
            className="hidden"
          />
        </label>
      </div>

      {preview && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-50/70 p-3.5 space-y-2.5 dark:bg-amber-950/30">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                Ready to Restore: {preview.filename}
              </div>
              <div className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                Exported {formatShortDate(preview.exportedAt)} ·{" "}
                {preview.includesApiKey
                  ? "Includes Gemini API key"
                  : "No API key (keeps existing key)"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPreview(null)}
              aria-label="Cancel restore"
              className="rounded-full p-1 text-amber-800 hover:bg-amber-200/50 dark:text-amber-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[11px] font-medium text-[var(--text-primary)]">
            <div className="rounded-lg bg-[var(--bg-surface)] px-2 py-1">
              {preview.counts.stores} Store(s)
            </div>
            <div className="rounded-lg bg-[var(--bg-surface)] px-2 py-1">
              {preview.counts.recipes} Recipes
            </div>
            <div className="rounded-lg bg-[var(--bg-surface)] px-2 py-1">
              {preview.counts.pantryItems} Pantry
            </div>
            <div className="rounded-lg bg-[var(--bg-surface)] px-2 py-1">
              {preview.counts.mealPlans} Plans
            </div>
            <div className="rounded-lg bg-[var(--bg-surface)] px-2 py-1">
              {preview.counts.trips} Trips
            </div>
            <div className="rounded-lg bg-[var(--bg-surface)] px-2 py-1">
              {preview.counts.users} Members · {preview.counts.uploads} Photos
            </div>
          </div>

          <p className="text-[11px] text-amber-900 dark:text-amber-200">
            Restoring replaces the current workspace data with this backup snapshot.
          </p>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleConfirmRestore}
              disabled={restoring}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {restoring ? "Restoring..." : "Confirm & Overwrite Current Data"}
            </button>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
