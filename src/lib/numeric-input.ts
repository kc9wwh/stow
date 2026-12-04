export type NumericMode = "integer" | "decimal";

export interface ParseNumericOptions {
  mode: NumericMode;
  min?: number;
  max?: number;
  allowEmpty?: boolean;
}

export interface ParsedNumericResult {
  valid: boolean;
  value: number | null;
  empty: boolean;
}

/**
 * Sanitize raw user input while typing so numeric fields can be emptied or
 * partially edited (e.g. "", ".", "2.", ".5") without snapping back to defaults.
 */
export function sanitizeNumericDraft(raw: string, mode: NumericMode): string {
  if (mode === "integer") {
    return raw.replace(/\D/g, "");
  }

  let seenDot = false;
  let out = "";
  for (const ch of raw) {
    if (ch >= "0" && ch <= "9") {
      out += ch;
    } else if (ch === "." && !seenDot) {
      seenDot = true;
      out += ch;
    }
  }
  return out;
}

/**
 * Strictly parse and validate a numeric draft string against mode and bounds.
 */
export function parseNumericDraft(
  raw: string,
  opts: ParseNumericOptions
): ParsedNumericResult {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return {
      valid: Boolean(opts.allowEmpty),
      value: null,
      empty: true,
    };
  }

  const pattern = opts.mode === "integer" ? /^\d+$/ : /^(?:\d+\.?\d*|\.\d+)$/;
  if (!pattern.test(trimmed)) {
    return { valid: false, value: null, empty: false };
  }

  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return { valid: false, value: null, empty: false };
  }

  if (opts.mode === "integer" && !Number.isInteger(num)) {
    return { valid: false, value: null, empty: false };
  }

  if (opts.min !== undefined && num < opts.min) {
    return { valid: false, value: null, empty: false };
  }

  if (opts.max !== undefined && num > opts.max) {
    return { valid: false, value: null, empty: false };
  }

  return { valid: true, value: num, empty: false };
}

/**
 * Parse a dollar string into integer cents. Rejects empty strings by default
 * so cleared inputs never silently evaluate to 0 cents.
 */
export function parseDollarsToCents(
  raw: string,
  opts?: { allowEmpty?: boolean; minCents?: number }
): { valid: boolean; cents: number | null; empty: boolean } {
  const minDollars = (opts?.minCents ?? 0) / 100;
  const parsed = parseNumericDraft(raw, {
    mode: "decimal",
    min: minDollars,
    allowEmpty: opts?.allowEmpty,
  });

  if (!parsed.valid) {
    return { valid: false, cents: null, empty: parsed.empty };
  }

  if (parsed.value === null) {
    return { valid: true, cents: null, empty: true };
  }

  return {
    valid: true,
    cents: Math.round(parsed.value * 100),
    empty: false,
  };
}

/**
 * Format a committed numeric value for display inside an input.
 */
export function formatNumericValue(
  value: number,
  opts?: { mode?: NumericMode; decimals?: number }
): string {
  if (opts?.decimals !== undefined) {
    return value.toFixed(opts.decimals);
  }
  if (opts?.mode === "integer") {
    return String(Math.round(value));
  }
  return String(value);
}

/**
 * Step an integer draft string by `delta`, clamping to [min, max].
 * When the current draft is empty or invalid, stepping begins at `min` on +1.
 */
export function stepIntegerDraft(
  raw: string,
  delta: number,
  opts?: { min?: number; max?: number }
): string {
  const min = opts?.min ?? 1;
  const max = opts?.max;
  const parsed = parseNumericDraft(raw, { mode: "integer" });
  const base = parsed.valid && parsed.value !== null ? parsed.value : min - 1;
  let next = base + delta;
  if (next < min) next = min;
  if (max !== undefined && next > max) next = max;
  return String(next);
}
