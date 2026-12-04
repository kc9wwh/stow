"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  FolderPlus,
  Layers,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { parseIngredientLine } from "@/lib/recipes/ingredient-parser";
import {
  detectIngredientSectionHeader,
  extractSectionNames,
  groupIngredientsBySection,
  normalizeSectionName,
  parseIngredientsWithSections,
  splitExistingHeaderRowsIntoSections,
} from "@/lib/recipes/sections";

export interface EditableRecipeIngredient {
  clientId: string;
  id?: string;
  rawText: string;
  canonicalName: string;
  quantity: number | null;
  unit: string | null;
  prepNote: string | null;
  section: string | null;
  isOptional?: boolean;
}

export function makeIngredientClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ing-${Math.random().toString(36).slice(2, 10)}`;
}

export function IngredientSectionEditor({
  ingredients,
  onChange,
  compact = false,
}: {
  ingredients: EditableRecipeIngredient[];
  onChange: (next: EditableRecipeIngredient[]) => void;
  compact?: boolean;
}) {
  const [customSections, setCustomSections] = useState<string[]>(() =>
    extractSectionNames(ingredients)
  );
  const [newSectionInput, setNewSectionInput] = useState("");
  const [newIngLine, setNewIngLine] = useState("");
  const [newIngSection, setNewIngSection] = useState<string>("");
  const [showReparse, setShowReparse] = useState(false);
  const [reparseText, setReparseText] = useState("");
  const [sectionDrafts, setSectionDrafts] = useState<Record<string, string>>({});

  // Sync any section names coming from ingredients into customSections without dropping empty custom sections
  useEffect(() => {
    const fromIngs = extractSectionNames(ingredients);
    if (fromIngs.length === 0) return;
    setCustomSections((prev) => {
      const seen = new Set(prev.map((s) => s.toLowerCase()));
      const merged = [...prev];
      let changed = false;
      for (const s of fromIngs) {
        if (!seen.has(s.toLowerCase())) {
          seen.add(s.toLowerCase());
          merged.push(s);
          changed = true;
        }
      }
      return changed ? merged : prev;
    });
  }, [ingredients]);

  const groups = useMemo(() => groupIngredientsBySection(ingredients), [ingredients]);

  // Combine groups with any empty custom sections so newly added sections render immediately
  const renderedGroups = useMemo(() => {
    const existingKeys = new Set(groups.map((g) => g.key));
    const emptyExtras = customSections
      .filter((s) => !existingKeys.has(s.toLowerCase()))
      .map((s) => ({
        key: s.toLowerCase(),
        section: s,
        items: [] as Array<{ item: EditableRecipeIngredient; index: number }>,
      }));
    return [...groups, ...emptyExtras];
  }, [groups, customSections]);

  const allSectionOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const s of [...customSections, ...extractSectionNames(ingredients)]) {
      const norm = normalizeSectionName(s);
      if (norm && !seen.has(norm.toLowerCase())) {
        seen.add(norm.toLowerCase());
        list.push(norm);
      }
    }
    return list;
  }, [customSections, ingredients]);

  const hasUnparsedHeaderRows = useMemo(
    () => ingredients.some((row) => detectIngredientSectionHeader(row.rawText) !== null),
    [ingredients]
  );

  const handleAddSection = () => {
    const norm = normalizeSectionName(newSectionInput);
    if (!norm) return;
    setCustomSections((prev) => {
      if (prev.some((s) => s.toLowerCase() === norm.toLowerCase())) return prev;
      return [...prev, norm];
    });
    setNewIngSection(norm);
    setNewSectionInput("");
  };

  const handleRenameSection = (oldSection: string, rawNext: string) => {
    const next = normalizeSectionName(rawNext);
    const oldKey = oldSection.toLowerCase();
    setSectionDrafts((prev) => {
      const copy = { ...prev };
      delete copy[oldKey];
      return copy;
    });

    if (!next || next.toLowerCase() === oldKey) {
      if (next && next !== oldSection) {
        onChange(
          ingredients.map((row) =>
            normalizeSectionName(row.section)?.toLowerCase() === oldKey
              ? { ...row, section: next }
              : row
          )
        );
        setCustomSections((prev) =>
          prev.map((s) => (s.toLowerCase() === oldKey ? next : s))
        );
      }
      return;
    }

    onChange(
      ingredients.map((row) =>
        normalizeSectionName(row.section)?.toLowerCase() === oldKey
          ? { ...row, section: next }
          : row
      )
    );
    setCustomSections((prev) => {
      const replaced = prev.map((s) => (s.toLowerCase() === oldKey ? next : s));
      const seen = new Set<string>();
      return replaced.filter((s) => {
        const k = s.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    });
    if (newIngSection.toLowerCase() === oldKey) {
      setNewIngSection(next);
    }
  };

  const handleUngroupSection = (sectionName: string) => {
    const key = sectionName.toLowerCase();
    onChange(
      ingredients.map((row) =>
        normalizeSectionName(row.section)?.toLowerCase() === key
          ? { ...row, section: null }
          : row
      )
    );
    setCustomSections((prev) => prev.filter((s) => s.toLowerCase() !== key));
    if (newIngSection.toLowerCase() === key) {
      setNewIngSection("");
    }
  };

  const handleAutoDetectHeaders = () => {
    const res = splitExistingHeaderRowsIntoSections(ingredients);
    if (res.detectedHeaders > 0 && res.items.length > 0) {
      onChange(res.items);
      setCustomSections(extractSectionNames(res.items));
    }
  };

  const handleReparseApply = () => {
    const parsed = parseIngredientsWithSections(reparseText);
    if (parsed.length === 0) return;
    const next: EditableRecipeIngredient[] = parsed.map((p) => ({
      clientId: makeIngredientClientId(),
      rawText: p.rawText,
      canonicalName: p.canonicalName,
      quantity: p.quantity,
      unit: p.unit,
      prepNote: p.prepNote,
      section: p.section,
      isOptional: false,
    }));
    onChange(next);
    setCustomSections(extractSectionNames(next));
    setShowReparse(false);
    setReparseText("");
  };

  const handleAddIngredient = () => {
    if (!newIngLine.trim()) return;
    const parsed = parseIngredientLine(newIngLine);
    const targetSection = normalizeSectionName(newIngSection);
    onChange([
      ...ingredients,
      {
        clientId: makeIngredientClientId(),
        rawText: parsed.rawText,
        canonicalName: parsed.canonicalName,
        quantity: parsed.quantity,
        unit: parsed.unit,
        prepNote: parsed.prepNote,
        section: targetSection,
        isOptional: false,
      },
    ]);
    setNewIngLine("");
  };

  const swapIndices = (idxA: number, idxB: number) => {
    if (idxA < 0 || idxB < 0 || idxA >= ingredients.length || idxB >= ingredients.length) {
      return;
    }
    const copy = [...ingredients];
    const tmp = copy[idxA];
    copy[idxA] = copy[idxB];
    copy[idxB] = tmp;
    onChange(copy);
  };

  const hasAnyNamedSection = renderedGroups.some((g) => g.section !== null);

  return (
    <div className="space-y-2.5">
      {/* Header & Section Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
          Ingredients ({ingredients.length})
          {allSectionOptions.length > 0 && (
            <span className="ml-1.5 font-semibold normal-case text-emerald-600 dark:text-emerald-400">
              · {allSectionOptions.length}{" "}
              {allSectionOptions.length === 1 ? "section" : "sections"}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasUnparsedHeaderRows && (
            <button
              type="button"
              onClick={handleAutoDetectHeaders}
              data-testid="auto-detect-sections-btn"
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200"
            >
              <Sparkles className="h-3 w-3" />
              Auto-detect Headers
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowReparse((v) => !v)}
            data-testid="toggle-reparse-btn"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <Layers className="h-3 w-3" />
            {showReparse ? "Hide Re-parse" : "Paste / Re-parse"}
          </button>
        </div>
      </div>

      {/* Add Section Toolbar */}
      <div className="flex gap-1.5">
        <input
          value={newSectionInput}
          onChange={(e) => setNewSectionInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleAddSection();
            }
          }}
          placeholder="New section (e.g. Spicy Mayo, For the Chicken)"
          data-testid="add-section-input"
          className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs"
        />
        <button
          type="button"
          onClick={handleAddSection}
          data-testid="add-section-btn"
          className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          Add Section
        </button>
      </div>

      {/* Collapsible Paste & Re-parse Box (collapsed by default) */}
      {showReparse && (
        <div className="space-y-2 rounded-2xl border border-emerald-500/30 bg-[var(--bg-subtle)] p-3">
          <p className="text-[11px] text-[var(--text-secondary)]">
            Paste an ingredient list with component headers (e.g.{" "}
            <span className="font-semibold">For the Chicken:</span> or blank-line headings
            from ReciMe) to re-parse sections.
          </p>
          <textarea
            rows={5}
            value={reparseText}
            onChange={(e) => setReparseText(e.target.value)}
            placeholder={"For the Chicken:\n1 lb chicken thighs\n1 tsp smoked paprika\n\nSpicy Mayo:\n1/2 cup mayonnaise\n1 tbsp sriracha"}
            data-testid="reparse-textarea"
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowReparse(false)}
              className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleReparseApply}
              data-testid="reparse-apply-btn"
              className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-700"
            >
              Parse &amp; Replace
            </button>
          </div>
        </div>
      )}

      {/* Grouped Ingredient Rows */}
      <div className="space-y-2.5">
        {renderedGroups.map((group) => {
          const sectionKey = group.key;
          const displayDraft =
            group.section !== null
              ? (sectionDrafts[sectionKey] ?? group.section)
              : "";

          return (
            <div
              key={sectionKey || "__unsectioned"}
              className={
                hasAnyNamedSection
                  ? "space-y-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 p-2.5"
                  : "space-y-1.5"
              }
            >
              {hasAnyNamedSection && (
                <div className="flex items-center justify-between gap-2 pb-0.5">
                  {group.section !== null ? (
                    <>
                      <input
                        value={displayDraft}
                        onChange={(e) =>
                          setSectionDrafts((prev) => ({
                            ...prev,
                            [sectionKey]: e.target.value,
                          }))
                        }
                        onBlur={(e) =>
                          handleRenameSection(group.section!, e.target.value)
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            e.currentTarget.blur();
                          }
                        }}
                        aria-label={`Section name ${group.section}`}
                        className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-bold text-emerald-700 hover:border-[var(--border-subtle)] focus:border-emerald-500 focus:bg-[var(--bg-surface)] focus:outline-none dark:text-emerald-300"
                      />
                      <button
                        type="button"
                        onClick={() => handleUngroupSection(group.section!)}
                        className="shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-rose-600"
                      >
                        Ungroup
                      </button>
                    </>
                  ) : (
                    <span className="px-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      General / Unsectioned
                    </span>
                  )}
                </div>
              )}

              {group.items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-subtle)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                  No ingredients in this section yet — assign one using the section dropdown below.
                </div>
              ) : (
                group.items.map(({ item: ing, index: idx }, posInGroup) => (
                  <div
                    key={ing.clientId}
                    className={`flex flex-wrap items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs ${
                      compact ? "" : "sm:flex-nowrap"
                    }`}
                  >
                    <input
                      value={ing.rawText}
                      onChange={(e) => {
                        const val = e.target.value;
                        const prevParsed = parseIngredientLine(ing.rawText);
                        const nextParsed = parseIngredientLine(val);
                        const shouldUpdateCanonical =
                          !ing.canonicalName.trim() ||
                          ing.canonicalName.trim().toLowerCase() ===
                            prevParsed.canonicalName;

                        onChange(
                          ingredients.map((row, rIdx) =>
                            rIdx === idx
                              ? {
                                  ...row,
                                  rawText: val,
                                  quantity: nextParsed.quantity,
                                  unit: nextParsed.unit,
                                  prepNote: nextParsed.prepNote,
                                  canonicalName: shouldUpdateCanonical
                                    ? nextParsed.canonicalName
                                    : row.canonicalName,
                                }
                              : row
                          )
                        );
                      }}
                      aria-label="Ingredient line"
                      className="min-w-[140px] flex-1 bg-transparent font-medium"
                    />
                    <input
                      value={ing.canonicalName}
                      onChange={(e) => {
                        const val = e.target.value;
                        onChange(
                          ingredients.map((row, rIdx) =>
                            rIdx === idx ? { ...row, canonicalName: val } : row
                          )
                        );
                      }}
                      title="Canonical ingredient name"
                      aria-label="Canonical ingredient name"
                      className="w-24 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)]"
                    />
                    {allSectionOptions.length > 0 && (
                      <select
                        value={normalizeSectionName(ing.section) ?? ""}
                        onChange={(e) => {
                          const nextSec = normalizeSectionName(e.target.value);
                          onChange(
                            ingredients.map((row, rIdx) =>
                              rIdx === idx ? { ...row, section: nextSec } : row
                            )
                          );
                        }}
                        aria-label="Ingredient section"
                        data-testid={`ingredient-section-select-${idx}`}
                        className="max-w-[130px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-[11px] text-[var(--text-secondary)]"
                      >
                        <option value="">No section</option>
                        {allSectionOptions.map((sec) => (
                          <option key={sec} value={sec}>
                            {sec}
                          </option>
                        ))}
                      </select>
                    )}
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={posInGroup === 0}
                        onClick={() =>
                          swapIndices(idx, group.items[posInGroup - 1].index)
                        }
                        aria-label="Move ingredient up"
                        className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={posInGroup === group.items.length - 1}
                        onClick={() =>
                          swapIndices(idx, group.items[posInGroup + 1].index)
                        }
                        aria-label="Move ingredient down"
                        className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChange(ingredients.filter((_, rIdx) => rIdx !== idx))
                        }
                        aria-label="Remove ingredient"
                        className="rounded p-1 text-[var(--text-secondary)] hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          );
        })}
      </div>

      {/* Add Ingredient Bar */}
      <div className="flex flex-wrap gap-1.5">
        <input
          value={newIngLine}
          onChange={(e) => setNewIngLine(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleAddIngredient();
            }
          }}
          placeholder="Add ingredient (e.g. 2 tbsp butter)"
          className="min-w-[160px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs"
        />
        {allSectionOptions.length > 0 && (
          <select
            value={newIngSection}
            onChange={(e) => setNewIngSection(e.target.value)}
            aria-label="New ingredient section"
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1.5 text-xs"
          >
            <option value="">No section</option>
            {allSectionOptions.map((sec) => (
              <option key={sec} value={sec}>
                {sec}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={handleAddIngredient}
          aria-label="Add ingredient"
          className="rounded-xl bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white dark:bg-slate-100 dark:text-slate-900"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
