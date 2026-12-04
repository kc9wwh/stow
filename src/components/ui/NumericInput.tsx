"use client";

import React, { useRef, useState } from "react";
import {
  formatNumericValue,
  type NumericMode,
  parseNumericDraft,
  sanitizeNumericDraft,
} from "@/lib/numeric-input";

export interface NumericInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "type" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step" | "inputMode"
  > {
  value: string;
  onValueChange: (value: string) => void;
  mode?: NumericMode;
  min?: number;
  max?: number;
  allowEmpty?: boolean;
  formatDecimals?: number;
  selectOnFocus?: boolean;
  invalid?: boolean;
  showInvalidBorder?: boolean;
  revertOnInvalidBlur?: string;
  onCommitValue?: (value: number | null, raw: string) => void;
}

export function NumericInput({
  value,
  onValueChange,
  mode = "decimal",
  min,
  max,
  allowEmpty = false,
  formatDecimals,
  selectOnFocus = true,
  invalid,
  showInvalidBorder = true,
  revertOnInvalidBlur,
  onCommitValue,
  className = "",
  onFocus,
  onMouseUp,
  onBlur,
  onKeyDown,
  ...rest
}: NumericInputProps) {
  const justFocusedRef = useRef(false);
  const [hasBlurred, setHasBlurred] = useState(false);

  const parsed = parseNumericDraft(value, { mode, min, max, allowEmpty });
  const isInvalid = invalid ?? (hasBlurred && !parsed.valid);

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setHasBlurred(false);
    if (selectOnFocus) {
      e.currentTarget.select();
      justFocusedRef.current = true;
    }
    onFocus?.(e);
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLInputElement>) => {
    if (justFocusedRef.current) {
      e.preventDefault();
      justFocusedRef.current = false;
    }
    onMouseUp?.(e);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = sanitizeNumericDraft(e.target.value, mode);
    onValueChange(next);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    justFocusedRef.current = false;
    const result = parseNumericDraft(value, { mode, min, max, allowEmpty });

    if (result.valid && result.value !== null) {
      const formatted = formatNumericValue(result.value, {
        mode,
        decimals: formatDecimals,
      });
      if (formatted !== value) {
        onValueChange(formatted);
      }
      setHasBlurred(false);
      onCommitValue?.(result.value, formatted);
    } else if (result.valid && result.empty && allowEmpty) {
      if (value !== "") {
        onValueChange("");
      }
      setHasBlurred(false);
      onCommitValue?.(null, "");
    } else if (revertOnInvalidBlur !== undefined) {
      onValueChange(revertOnInvalidBlur);
      setHasBlurred(false);
    } else {
      setHasBlurred(true);
    }

    onBlur?.(e);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;

    if (revertOnInvalidBlur !== undefined) {
      if (e.key === "Escape") {
        e.preventDefault();
        onValueChange(revertOnInvalidBlur);
        setHasBlurred(false);
        e.currentTarget.blur();
      } else if (e.key === "Enter") {
        e.currentTarget.blur();
      }
    }
  };

  const invalidClasses =
    isInvalid && showInvalidBorder
      ? "!border-rose-500 focus:outline-none focus:ring-1 focus:ring-rose-500"
      : "";

  return (
    <input
      {...rest}
      type="text"
      inputMode={mode === "integer" ? "numeric" : "decimal"}
      autoComplete="off"
      value={value}
      onFocus={handleFocus}
      onMouseUp={handleMouseUp}
      onChange={handleChange}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      aria-invalid={isInvalid || undefined}
      className={`${className} ${invalidClasses}`.trim()}
    />
  );
}
