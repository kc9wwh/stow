"use client";

import React, { useState } from "react";
import { Camera, FileText, Globe, PenLine, Plus, Sparkles, Trash2, X } from "lucide-react";
import { fileToImageInput } from "@/lib/format";
import { parseIngredientLine } from "@/lib/recipes/ingredient-parser";
import { useApp } from "@/components/providers/AppProvider";

type ImportTab = "photo" | "url" | "text" | "manual";

interface EditableIngredient {
  rawText: string;
  canonicalName: string;
  quantity: number | null;
  unit: string | null;
  prepNote: string | null;
}

interface DraftRecipe {
  title: string;
  description: string;
  servings: number;
  prepTimeMinutes: number | null;
  cookTimeMinutes: number | null;
  sourceType: "manual" | "url" | "social_text" | "photo_card" | "meal_kit_card";
  sourceUrl: string | null;
  imageBase64: string | null;
  imageMimeType: string | null;
  ingredients: EditableIngredient[];
  instructions: string[];
  tags: string[];
}

export function RecipeImportModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { activeUser, aiStatus, notify } = useApp();
  const [tab, setTab] = useState<ImportTab>("photo");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  const [urlInput, setUrlInput] = useState("");
  const [rawText, setRawText] = useState("");
  const [usedMock, setUsedMock] = useState(false);
  const [draft, setDraft] = useState<DraftRecipe | null>(null);
  const [newIngLine, setNewIngLine] = useState("");

  if (!open) return null;

  const reset = () => {
    setDraft(null);
    setUrlInput("");
    setRawText("");
    setUsedMock(false);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const runPhotoExtract = async (images: Array<{ base64: string; mimeType: string }>) => {
    setBusy(true);
    try {
      const res = await fetch("/api/ai/extract-recipe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Extraction failed");

      setUsedMock(Boolean(json.aiStatus?.isMock));
      setDraft({
        title: json.recipe.title,
        description: json.recipe.description ?? "",
        servings: json.recipe.servings ?? 4,
        prepTimeMinutes: json.recipe.prepTimeMinutes ?? null,
        cookTimeMinutes: json.recipe.cookTimeMinutes ?? null,
        sourceType: images.length > 1 ? "meal_kit_card" : "photo_card",
        sourceUrl: null,
        imageBase64: images[0]?.base64 ?? null,
        imageMimeType: images[0]?.mimeType ?? null,
        ingredients: json.recipe.ingredients,
        instructions: json.recipe.instructions,
        tags: json.recipe.tags ?? [],
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to extract recipe", "error");
    } finally {
      setBusy(false);
    }
  };

  const handlePhotoFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    const imgs = await Promise.all(files.map(fileToImageInput));
    await runPhotoExtract(imgs);
  };

  const handleUrlScrape = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setBusy(true);
    try {
      const res = await fetch("/api/recipes/import-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: urlInput.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "URL import failed");

      setUsedMock(json.method === "ai_fallback" && Boolean(json.aiStatus?.isMock));
      setDraft({
        title: json.recipe.title,
        description: json.recipe.description ?? "",
        servings: json.recipe.servings ?? 4,
        prepTimeMinutes: json.recipe.prepTimeMinutes ?? null,
        cookTimeMinutes: json.recipe.cookTimeMinutes ?? null,
        sourceType: "url",
        sourceUrl: json.sourceUrl,
        imageBase64: null,
        imageMimeType: null,
        ingredients: json.recipe.ingredients,
        instructions: json.recipe.instructions,
        tags: json.recipe.tags ?? [],
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to import URL", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleParseText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawText.trim()) return;
    setBusy(true);
    try {
      const res = await fetch("/api/ai/parse-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawText: rawText.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Text parsing failed");

      setUsedMock(Boolean(json.aiStatus?.isMock));
      setDraft({
        title: json.recipe.title,
        description: json.recipe.description ?? "",
        servings: json.recipe.servings ?? 4,
        prepTimeMinutes: json.recipe.prepTimeMinutes ?? null,
        cookTimeMinutes: json.recipe.cookTimeMinutes ?? null,
        sourceType: "social_text",
        sourceUrl: null,
        imageBase64: null,
        imageMimeType: null,
        ingredients: json.recipe.ingredients,
        instructions: json.recipe.instructions,
        tags: json.recipe.tags ?? [],
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to parse text", "error");
    } finally {
      setBusy(false);
    }
  };

  const startManualDraft = () => {
    setUsedMock(false);
    setDraft({
      title: "",
      description: "",
      servings: 4,
      prepTimeMinutes: 15,
      cookTimeMinutes: 25,
      sourceType: "manual",
      sourceUrl: null,
      imageBase64: null,
      imageMimeType: null,
      ingredients: [
        {
          rawText: "1 lb chicken breast",
          canonicalName: "chicken breast",
          quantity: 1,
          unit: "lb",
          prepNote: null,
        },
      ],
      instructions: ["Season ingredients and cook until done."],
      tags: ["homemade"],
    });
  };

  const handleAddIngredientToDraft = () => {
    if (!draft || !newIngLine.trim()) return;
    const parsed = parseIngredientLine(newIngLine);
    setDraft({
      ...draft,
      ingredients: [
        ...draft.ingredients,
        {
          rawText: parsed.rawText,
          canonicalName: parsed.canonicalName,
          quantity: parsed.quantity,
          unit: parsed.unit,
          prepNote: parsed.prepNote,
        },
      ],
    });
    setNewIngLine("");
  };

  const handleSaveRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedInstructions = draft
      ? draft.instructions.map((l) => l.trim()).filter(Boolean)
      : [];
    if (
      !draft ||
      !draft.title.trim() ||
      draft.ingredients.length === 0 ||
      cleanedInstructions.length === 0
    ) {
      notify(
        "Please provide a title, at least one ingredient, and at least one instruction step",
        "error"
      );
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/recipes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...draft,
          title: draft.title.trim(),
          instructions: cleanedInstructions,
          createdByUserId: activeUser?.id ?? null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save recipe");
      notify(`Saved "${draft.title}" to Recipes`);
      reset();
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
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-bold">
            {draft ? "Review & Confirm Recipe" : "Import or Create Recipe"}
          </h3>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-full p-1 hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!draft ? (
          <div className="space-y-4">
            {/* Tab Selector */}
            <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-[var(--bg-subtle)] p-1 text-xs font-semibold">
              {(
                [
                  { id: "photo", label: "Photo Card", icon: Camera },
                  { id: "url", label: "URL", icon: Globe },
                  { id: "text", label: "Social Text", icon: FileText },
                  { id: "manual", label: "Manual", icon: PenLine },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`flex flex-col items-center gap-1 rounded-xl py-2 transition ${
                    tab === id
                      ? "bg-[var(--bg-surface)] text-emerald-600 shadow-xs dark:text-emerald-400"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {tab === "photo" && (
              <div className="space-y-3">
                <p className="text-xs text-[var(--text-secondary)]">
                  Upload a handwritten family recipe card or front + back photos of a
                  HelloFresh / meal-kit card.
                </p>
                <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-6 text-center hover:border-emerald-500">
                  <Camera className="h-8 w-8 text-emerald-600" />
                  <span className="text-sm font-semibold">
                    {busy ? "Extracting recipe..." : "Select 1 or 2 Recipe Card Photos"}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handlePhotoFiles}
                    className="hidden"
                  />
                </label>
                {aiStatus?.isMock && (
                  <button
                    type="button"
                    onClick={() => runPhotoExtract([])}
                    disabled={busy}
                    data-testid="mock-extract-recipe-btn"
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-50 py-2.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-200"
                  >
                    <Sparkles className="h-4 w-4" />
                    {busy ? "Extracting..." : "Try Sample Meal-Kit Card (Mock AI)"}
                  </button>
                )}
              </div>
            )}

            {tab === "url" && (
              <form onSubmit={handleUrlScrape} className="space-y-3">
                <p className="text-xs text-[var(--text-secondary)]">
                  Import from Allrecipes or food blogs using Schema.org JSON-LD (or AI fallback).
                </p>
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://www.allrecipes.com/recipe/..."
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-sm"
                  required
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {busy ? "Fetching Recipe..." : "Fetch & Preview"}
                </button>
              </form>
            )}

            {tab === "text" && (
              <form onSubmit={handleParseText} className="space-y-3">
                <p className="text-xs text-[var(--text-secondary)]">
                  Paste an Instagram Reel caption, TikTok description, or copied notes.
                </p>
                <textarea
                  rows={6}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder={"Creamy Garlic Pasta\n16 oz rigatoni\n1 cup heavy cream\n1. Boil pasta...\n2. Simmer sauce..."}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-sm"
                  required
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {busy ? "Parsing Text..." : "Parse into Structured Recipe"}
                </button>
              </form>
            )}

            {tab === "manual" && (
              <div className="space-y-3 py-2 text-center">
                <p className="text-sm text-[var(--text-secondary)]">
                  Start with a blank structured recipe form.
                </p>
                <button
                  type="button"
                  onClick={startManualDraft}
                  className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white"
                >
                  Open Blank Recipe Editor
                </button>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSaveRecipe} className="space-y-3">
            {usedMock && (
              <div className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                Mock AI Mode — review extracted ingredients & steps before saving.
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Recipe Title
              </label>
              <input
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm font-semibold"
                required
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Servings
                </label>
                <input
                  type="number"
                  min="1"
                  value={draft.servings}
                  onChange={(e) =>
                    setDraft({ ...draft, servings: Math.max(1, Number(e.target.value) || 1) })
                  }
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Prep (min)
                </label>
                <input
                  type="number"
                  min="0"
                  value={draft.prepTimeMinutes ?? ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      prepTimeMinutes: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Cook (min)
                </label>
                <input
                  type="number"
                  min="0"
                  value={draft.cookTimeMinutes ?? ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      cookTimeMinutes: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
            </div>

            {/* Ingredients */}
            <div className="space-y-1.5">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Ingredients ({draft.ingredients.length})
              </div>
              {draft.ingredients.map((ing, idx) => (
                <div
                  key={`${ing.rawText}-${idx}`}
                  className="flex items-center gap-2 rounded-xl bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs"
                >
                  <input
                    value={ing.rawText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraft({
                        ...draft,
                        ingredients: draft.ingredients.map((row, rIdx) =>
                          rIdx === idx ? { ...row, rawText: val } : row
                        ),
                      });
                    }}
                    className="min-w-0 flex-1 bg-transparent font-medium"
                  />
                  <input
                    value={ing.canonicalName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraft({
                        ...draft,
                        ingredients: draft.ingredients.map((row, rIdx) =>
                          rIdx === idx ? { ...row, canonicalName: val } : row
                        ),
                      });
                    }}
                    title="Canonical ingredient name"
                    className="w-28 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        ingredients: draft.ingredients.filter((_, rIdx) => rIdx !== idx),
                      })
                    }
                    className="text-[var(--text-secondary)] hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}

              <div className="flex gap-1.5">
                <input
                  value={newIngLine}
                  onChange={(e) => setNewIngLine(e.target.value)}
                  placeholder="Add ingredient (e.g. 2 tbsp butter)"
                  className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddIngredientToDraft}
                  className="rounded-xl bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white dark:bg-slate-100 dark:text-slate-900"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Instructions */}
            <div>
              <label className="mb-1 block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Instructions (1 step per line)
              </label>
              <textarea
                rows={4}
                value={draft.instructions.join("\n")}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    instructions: e.target.value.split(/\r?\n/),
                  })
                }
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2.5 text-xs"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={reset}
                className="flex-1 rounded-xl border border-[var(--border-subtle)] py-2.5 text-sm font-semibold"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={saving}
                data-testid="confirm-save-recipe"
                className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save Recipe"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
