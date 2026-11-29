"use client";

import React, { useState } from "react";
import { Camera, CheckCircle2, Sparkles, X } from "lucide-react";
import { fileToImageInput } from "@/lib/format";
import { useApp } from "@/components/providers/AppProvider";

interface DetectedItem {
  canonicalName: string;
  displayName: string;
  location: "pantry" | "fridge" | "freezer" | "spice_rack" | "other";
  confidence: number;
  selected: boolean;
}

export function PantryScannerModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { activeUser, aiStatus, notify } = useApp();
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [items, setItems] = useState<DetectedItem[] | null>(null);
  const [usedMock, setUsedMock] = useState(false);

  if (!open) return null;

  const runScan = async (images: Array<{ base64: string; mimeType: string }>) => {
    setScanning(true);
    try {
      const res = await fetch("/api/ai/scan-pantry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Scan failed");

      setUsedMock(Boolean(json.aiStatus?.isMock));
      setItems(
        (json.result.items ?? []).map((i: Omit<DetectedItem, "selected">) => ({
          ...i,
          selected: true,
        }))
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to scan photo", "error");
    } finally {
      setScanning(false);
    }
  };

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    const imgs = await Promise.all(files.map(fileToImageInput));
    await runScan(imgs);
  };

  const handleConfirm = async () => {
    if (!items) return;
    const confirmed = items.filter((i) => i.selected);
    if (confirmed.length === 0) {
      notify("Select at least one item to add", "error");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/pantry/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: activeUser?.id,
          items: confirmed.map((c) => ({
            canonicalName: c.canonicalName,
            displayName: c.displayName,
            location: c.location,
            status: "in_stock",
          })),
        }),
      });
      if (!res.ok) throw new Error("Failed to save pantry items");
      notify(`Added ${confirmed.length} items to Pantry as In Stock`);
      setItems(null);
      onSaved();
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Save failed", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Camera className="h-5 w-5 text-emerald-600" />
            <h3 className="text-base font-bold">Spice Cupboard & Pantry Scanner</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1 hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!items ? (
          <div className="space-y-4 py-2">
            <p className="text-sm text-[var(--text-secondary)]">
              Snap a photo of your spice rack, fridge shelf, or pantry. Review the checklist
              before marking items <strong>In Stock</strong>.
            </p>

            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-6 text-center hover:border-emerald-500">
              <Camera className="h-8 w-8 text-emerald-600" />
              <span className="text-sm font-semibold">
                {scanning ? "Identifying items..." : "Upload Cupboard / Fridge Photos"}
              </span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleFiles}
                className="hidden"
              />
            </label>

            {aiStatus?.isMock && (
              <button
                type="button"
                onClick={() => runScan([])}
                disabled={scanning}
                data-testid="mock-scan-pantry-btn"
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-50 py-2.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-200"
              >
                <Sparkles className="h-4 w-4" />
                {scanning ? "Scanning..." : "Scan Sample Spice Rack (Mock AI)"}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {usedMock && (
              <div className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                Mock AI Mode — confirm which detected spices & staples are In Stock.
              </div>
            )}

            <div className="space-y-2">
              {items.map((item, idx) => (
                <div
                  key={`${item.canonicalName}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5"
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev
                            ? prev.map((row, rIdx) =>
                                rIdx === idx ? { ...row, selected: e.target.checked } : row
                              )
                            : prev
                        )
                      }
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">
                        {item.displayName}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {Math.round(item.confidence * 100)}% match
                      </div>
                    </div>
                  </label>

                  <select
                    value={item.location}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev
                          ? prev.map((row, rIdx) =>
                              rIdx === idx
                                ? {
                                    ...row,
                                    location: e.target.value as DetectedItem["location"],
                                  }
                                : row
                            )
                          : prev
                      )
                    }
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                  >
                    <option value="spice_rack">Spice Rack</option>
                    <option value="pantry">Pantry</option>
                    <option value="fridge">Fridge</option>
                    <option value="freezer">Freezer</option>
                  </select>
                </div>
              ))}
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setItems(null)}
                className="flex-1 rounded-xl border border-[var(--border-subtle)] py-2.5 text-sm font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={saving}
                data-testid="confirm-pantry-scan"
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {saving ? "Saving..." : "Add Selected as In Stock"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
