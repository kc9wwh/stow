"use client";

import React, { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { parseNumericDraft, stepIntegerDraft } from "@/lib/numeric-input";
import { NumericInput } from "@/components/ui/NumericInput";

export interface QuantityStepperProps {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  min?: number;
  max?: number;
  ariaLabel?: string;
  decrementLabel?: string;
  incrementLabel?: string;
  className?: string;
  invalid?: boolean;
  disabled?: boolean;
  "data-testid"?: string;
}

export function QuantityStepper({
  id,
  value,
  onValueChange,
  min = 1,
  max,
  ariaLabel = "Quantity",
  decrementLabel,
  incrementLabel,
  className = "",
  invalid,
  disabled = false,
  "data-testid": dataTestId,
}: QuantityStepperProps) {
  const [hasBlurred, setHasBlurred] = useState(false);

  const parsed = parseNumericDraft(value, { mode: "integer", min, max });
  const isInvalid = invalid ?? (hasBlurred && !parsed.valid);

  const canDecrement =
    !disabled && parsed.valid && parsed.value !== null && parsed.value > min;
  const canIncrement =
    !disabled &&
    (max === undefined || !parsed.valid || parsed.value === null || parsed.value < max);

  const decAria = decrementLabel ?? `Decrease ${ariaLabel.toLowerCase()}`;
  const incAria = incrementLabel ?? `Increase ${ariaLabel.toLowerCase()}`;

  const handleStep = (delta: number) => {
    setHasBlurred(false);
    onValueChange(stepIntegerDraft(value, delta, { min, max }));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      handleStep(1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      handleStep(-1);
    }
  };

  return (
    <div
      data-testid={dataTestId}
      className={`flex items-center overflow-hidden rounded-xl border bg-[var(--bg-subtle)] ${
        isInvalid
          ? "border-rose-500 ring-1 ring-rose-500"
          : "border-[var(--border-subtle)]"
      } ${className}`.trim()}
    >
      <button
        type="button"
        onClick={() => handleStep(-1)}
        disabled={!canDecrement}
        aria-label={decAria}
        className="flex h-9 w-8 shrink-0 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:pointer-events-none"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>

      <NumericInput
        id={id}
        aria-label={ariaLabel}
        mode="integer"
        min={min}
        max={max}
        allowEmpty={false}
        selectOnFocus={true}
        invalid={isInvalid}
        showInvalidBorder={false}
        disabled={disabled}
        value={value}
        onValueChange={onValueChange}
        onFocus={() => setHasBlurred(false)}
        onBlur={() => setHasBlurred(true)}
        onKeyDown={handleKeyDown}
        className="w-full min-w-0 border-0 bg-transparent px-1 py-2 text-center text-sm font-semibold tabular-nums focus:outline-none"
      />

      <button
        type="button"
        onClick={() => handleStep(1)}
        disabled={!canIncrement}
        aria-label={incAria}
        className="flex h-9 w-8 shrink-0 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:pointer-events-none"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
