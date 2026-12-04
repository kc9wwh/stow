"use client";

import React, { useState } from "react";
import { Camera, FileText, Globe, PenLine, Sparkles, X } from "lucide-react";
import { fileToImageInput } from "@/lib/format";
import { orderIngredientsBySection } from "@/lib/recipes/sections";
import { scaleRecipeIngredients } from "@/lib/recipes/scaling";
import { parseNumericDraft } from "@/lib/numeric-input";
import {
  IngredientSectionEditor,
  makeIngredientClientId,
  type EditableRecipeIngredient,
} from "@/components/recipes/IngredientSectionEditor";
import { useApp } from "@/components/providers/AppProvider";
import { NumericInput } from "@/components/ui/NumericInput";
import { QuantityStepper } from "@/components/ui/QuantityStepper";

type ImportTab = "photo" | "url" | "text" | "manual";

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
  ingredients: EditableRecipeIngredient[];
  instructions: string[];
  tags: string[];
}

function toEditableIngredients(
  items: Array<{
    rawText: string;
    canonicalName: string;
    quantity?: number | null;
    unit?: string | null;
    prepNote?: string | null;
    section?: string | null;
  }>
): EditableRecipeIngredient[] {
  return items.map((ing) => ({
    clientId: makeIngredientClientId(),
    rawText: ing.rawText,
    canonicalName: ing.canonicalName,
    quantity: ing.quantity ?? null,
    unit: ing.unit ?? null,
    prepNote: ing.prepNote ?? null,
    section: ing.section ?? null,
    isOptional: false,
  }));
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
  const [baselineServings, setBaselineServings] = useState(4);
  const [baselineIngredients, setBaselineIngredients] = useState<EditableRecipeIngredient[]>([]);
  const [servingsMode, setServingsMode] = useState<"scale" | "relabel">("scale");
  const [servingsInput, setServingsInput] = useState("4");
  const [prepTimeInput, setPrepTimeInput] = useState("");
  const [cookTimeInput, setCookTimeInput] = useState("");

  if (!open) return null;

  const loadDraft = (next: DraftRecipe) => {
    setDraft(next);
    setBaselineServings(next.servings);
    setBaselineIngredients(next.ingredients);
    setServingsMode("scale");
    setServingsInput(String(next.servings));
    setPrepTimeInput(next.prepTimeMinutes !== null ? String(next.prepTimeMinutes) : "");
    setCookTimeInput(next.cookTimeMinutes !== null ? String(next.cookTimeMinutes) : "");
  };

  const reset = () => {
    setDraft(null);
    setBaselineServings(4);
    setBaselineIngredients([]);
    setServingsMode("scale");
    setServingsInput("4");
    setPrepTimeInput("");
    setCookTimeInput("");
    setUrlInput("");
    setRawText("");
    setUsedMock(false);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleServingsInputChange = (nextValue: string) => {
    setServingsInput(nextValue);
    const parsed = parseNumericDraft(nextValue, { mode: "integer", min: 1 });
    if (!parsed.valid || parsed.value === null) return;
    const target = parsed.value;
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        servings: target,
        ingredients:
          servingsMode === "scale"
            ? scaleRecipeIngredients(baselineIngredients, baselineServings, target)
            : baselineIngredients,
      };
    });
  };

  const handleServingsModeChange = (nextMode: "scale" | "relabel") => {
    setServingsMode(nextMode);
    const parsed = parseNumericDraft(servingsInput, { mode: "integer", min: 1 });
    const target = parsed.valid && parsed.value !== null ? parsed.value : baselineServings;
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        servings: target,
        ingredients:
          nextMode === "scale"
            ? scaleRecipeIngredients(baselineIngredients, baselineServings, target)
            : baselineIngredients,
      };
    });
  };

  const handleRebaseToCurrentServings = () => {
    if (!draft) return;
    const parsed = parseNumericDraft(servingsInput, { mode: "integer", min: 1 });
    if (!parsed.valid || parsed.value === null) return;
    setBaselineServings(parsed.value);
    setBaselineIngredients(draft.ingredients);
    setServingsMode("scale");
  };

  const handleDraftIngredientsChange = (nextIngredients: EditableRecipeIngredient[]) => {
    const parsed = parseNumericDraft(servingsInput, { mode: "integer", min: 1 });
    const currentServings =
      parsed.valid && parsed.value !== null
        ? parsed.value
        : draft?.servings ?? baselineServings;
    setBaselineServings(currentServings);
    setBaselineIngredients(nextIngredients);
    setDraft((prev) => (prev ? { ...prev, ingredients: nextIngredients } : prev));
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
      loadDraft({
        title: json.recipe.title,
        description: json.recipe.description ?? "",
        servings: json.recipe.servings ?? 4,
        prepTimeMinutes: json.recipe.prepTimeMinutes ?? null,
        cookTimeMinutes: json.recipe.cookTimeMinutes ?? null,
        sourceType: images.length > 1 ? "meal_kit_card" : "photo_card",
        sourceUrl: null,
        imageBase64: images[0]?.base64 ?? null,
        imageMimeType: images[0]?.mimeType ?? null,
        ingredients: toEditableIngredients(json.recipe.ingredients),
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
      loadDraft({
        title: json.recipe.title,
        description: json.recipe.description ?? "",
        servings: json.recipe.servings ?? 4,
        prepTimeMinutes: json.recipe.prepTimeMinutes ?? null,
        cookTimeMinutes: json.recipe.cookTimeMinutes ?? null,
        sourceType: "url",
        sourceUrl: json.sourceUrl,
        imageBase64: null,
        imageMimeType: null,
        ingredients: toEditableIngredients(json.recipe.ingredients),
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
      loadDraft({
        title: json.recipe.title,
        description: json.recipe.description ?? "",
        servings: json.recipe.servings ?? 4,
        prepTimeMinutes: json.recipe.prepTimeMinutes ?? null,
        cookTimeMinutes: json.recipe.cookTimeMinutes ?? null,
        sourceType: "social_text",
        sourceUrl: null,
        imageBase64: null,
        imageMimeType: null,
        ingredients: toEditableIngredients(json.recipe.ingredients),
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
    loadDraft({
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
          clientId: makeIngredientClientId(),
          rawText: "1 lb chicken breast",
          canonicalName: "chicken breast",
          quantity: 1,
          unit: "lb",
          prepNote: null,
          section: null,
          isOptional: false,
        },
      ],
      instructions: ["Season ingredients and cook until done."],
      tags: ["homemade"],
    });
  };

  const servingsParsed = parseNumericDraft(servingsInput, { mode: "integer", min: 1 });
  const prepParsed = parseNumericDraft(prepTimeInput, {
    mode: "integer",
    min: 0,
    allowEmpty: true,
  });
  const cookParsed = parseNumericDraft(cookTimeInput, {
    mode: "integer",
    min: 0,
    allowEmpty: true,
  });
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
    if (
      !servingsParsed.valid ||
      servingsParsed.value === null ||
      !prepParsed.valid ||
      !cookParsed.valid
    ) {
      notify("Please enter valid servings (at least 1) and times.", "error");
      return;
    }

    setSaving(true);
    try {
      const orderedIngredients = orderIngredientsBySection(draft.ingredients).map(
        ({ clientId: _clientId, ...rest }) => rest
      );
      const res = await fetch("/api/recipes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...draft,
          ingredients: orderedIngredients,
          title: draft.title.trim(),
          servings: servingsParsed.value,
          prepTimeMinutes: prepParsed.value,
          cookTimeMinutes: cookParsed.value,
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

            <div className="grid grid-cols-[1.35fr_1fr_1fr] gap-2">
              <div>
                <label
                  htmlFor="recipe-draft-servings"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Servings
                </label>
                <QuantityStepper
                  id="recipe-draft-servings"
                  value={servingsInput}
                  onValueChange={handleServingsInputChange}
                  min={1}
                  ariaLabel="Servings"
                  data-testid="recipe-servings-stepper"
                />
              </div>
              <div>
                <label
                  htmlFor="recipe-draft-prep"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Prep (min)
                </label>
                <NumericInput
                  id="recipe-draft-prep"
                  mode="integer"
                  min={0}
                  allowEmpty
                  value={prepTimeInput}
                  onValueChange={setPrepTimeInput}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label
                  htmlFor="recipe-draft-cook"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Cook (min)
                </label>
                <NumericInput
                  id="recipe-draft-cook"
                  mode="integer"
                  min={0}
                  allowEmpty
                  value={cookTimeInput}
                  onValueChange={setCookTimeInput}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 px-2.5 py-1.5 text-[11px]">
              <div
                className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 font-semibold"
                role="group"
                aria-label="Servings adjustment mode"
              >
                <button
                  type="button"
                  onClick={() => handleServingsModeChange("scale")}
                  data-testid="import-servings-mode-scale"
                  className={`rounded-md px-2 py-1 transition ${
                    servingsMode === "scale"
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Scale ingredients
                </button>
                <button
                  type="button"
                  onClick={() => handleServingsModeChange("relabel")}
                  data-testid="import-servings-mode-relabel"
                  className={`rounded-md px-2 py-1 transition ${
                    servingsMode === "relabel"
                      ? "bg-amber-500 text-white shadow-xs"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Fix label only
                </button>
              </div>

              <div className="flex items-center gap-2" data-testid="import-servings-status">
                {servingsParsed.valid &&
                servingsParsed.value !== null &&
                servingsParsed.value !== baselineServings ? (
                  servingsMode === "scale" ? (
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                      Scaled {baselineServings} → {servingsParsed.value} (
                      {Number((servingsParsed.value / baselineServings).toFixed(2))}×)
                    </span>
                  ) : (
                    <>
                      <span className="font-semibold text-amber-700 dark:text-amber-300">
                        Label {baselineServings} → {servingsParsed.value} (unscaled)
                      </span>
                      <button
                        type="button"
                        onClick={handleRebaseToCurrentServings}
                        data-testid="import-rebase-servings-btn"
                        className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-semibold hover:border-emerald-500"
                      >
                        Use {servingsParsed.value} as base
                      </button>
                    </>
                  )
                ) : (
                  <span className="text-[var(--text-secondary)]">
                    Base: {baselineServings} servings
                  </span>
                )}
              </div>
            </div>

            {/* Ingredients */}
            <IngredientSectionEditor
              ingredients={draft.ingredients}
              compact
              onChange={handleDraftIngredientsChange}
            />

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
                disabled={
                  saving ||
                  !servingsParsed.valid ||
                  !prepParsed.valid ||
                  !cookParsed.valid
                }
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
