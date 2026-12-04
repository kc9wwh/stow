import { describe, expect, it } from "vitest";
import {
  formatNumericValue,
  parseDollarsToCents,
  parseNumericDraft,
  sanitizeNumericDraft,
  stepIntegerDraft,
} from "@/lib/numeric-input";

describe("sanitizeNumericDraft", () => {
  it("strips non-digits in integer mode and preserves empty string", () => {
    expect(sanitizeNumericDraft("", "integer")).toBe("");
    expect(sanitizeNumericDraft("12", "integer")).toBe("12");
    expect(sanitizeNumericDraft("1a2.5b-3", "integer")).toBe("1253");
  });

  it("allows partial decimal drafts while stripping invalid chars and extra dots", () => {
    expect(sanitizeNumericDraft("", "decimal")).toBe("");
    expect(sanitizeNumericDraft(".", "decimal")).toBe(".");
    expect(sanitizeNumericDraft("2.", "decimal")).toBe("2.");
    expect(sanitizeNumericDraft(".5", "decimal")).toBe(".5");
    expect(sanitizeNumericDraft("2.49", "decimal")).toBe("2.49");
    expect(sanitizeNumericDraft("$12.3.4abc", "decimal")).toBe("12.34");
    expect(sanitizeNumericDraft("-5.25", "decimal")).toBe("5.25");
  });
});

describe("parseNumericDraft", () => {
  it("handles empty strings according to allowEmpty", () => {
    expect(parseNumericDraft("", { mode: "integer" })).toEqual({
      valid: false,
      value: null,
      empty: true,
    });
    expect(parseNumericDraft("   ", { mode: "decimal", allowEmpty: true })).toEqual({
      valid: true,
      value: null,
      empty: true,
    });
  });

  it("validates integer mode and rejects decimals", () => {
    expect(parseNumericDraft("2", { mode: "integer", min: 1 })).toEqual({
      valid: true,
      value: 2,
      empty: false,
    });
    expect(parseNumericDraft("0", { mode: "integer", min: 1 })).toEqual({
      valid: false,
      value: null,
      empty: false,
    });
    expect(parseNumericDraft("2.5", { mode: "integer", min: 1 })).toEqual({
      valid: false,
      value: null,
      empty: false,
    });
    expect(parseNumericDraft("10", { mode: "integer", min: 1, max: 5 })).toEqual({
      valid: false,
      value: null,
      empty: false,
    });
  });

  it("validates decimal mode and rejects lone dot or negative", () => {
    expect(parseNumericDraft(".", { mode: "decimal" })).toEqual({
      valid: false,
      value: null,
      empty: false,
    });
    expect(parseNumericDraft("-1", { mode: "decimal", min: 0 })).toEqual({
      valid: false,
      value: null,
      empty: false,
    });
    expect(parseNumericDraft("2.", { mode: "decimal", min: 0 })).toEqual({
      valid: true,
      value: 2,
      empty: false,
    });
    expect(parseNumericDraft(".5", { mode: "decimal", min: 0.01 })).toEqual({
      valid: true,
      value: 0.5,
      empty: false,
    });
    expect(parseNumericDraft("0", { mode: "decimal", min: 0.01 })).toEqual({
      valid: false,
      value: null,
      empty: false,
    });
  });
});

describe("parseDollarsToCents", () => {
  it("never converts empty string to 0 cents unless allowEmpty is true", () => {
    expect(parseDollarsToCents("")).toEqual({
      valid: false,
      cents: null,
      empty: true,
    });
    expect(parseDollarsToCents("", { allowEmpty: true })).toEqual({
      valid: true,
      cents: null,
      empty: true,
    });
  });

  it("parses valid dollar amounts into integer cents", () => {
    expect(parseDollarsToCents("0.00")).toEqual({
      valid: true,
      cents: 0,
      empty: false,
    });
    expect(parseDollarsToCents("2.49")).toEqual({
      valid: true,
      cents: 249,
      empty: false,
    });
    expect(parseDollarsToCents(".99")).toEqual({
      valid: true,
      cents: 99,
      empty: false,
    });
    expect(parseDollarsToCents("19.99")).toEqual({
      valid: true,
      cents: 1999,
      empty: false,
    });
  });
});

describe("formatNumericValue", () => {
  it("formats decimals and integers cleanly", () => {
    expect(formatNumericValue(2.5, { decimals: 2 })).toBe("2.50");
    expect(formatNumericValue(3, { mode: "integer" })).toBe("3");
    expect(formatNumericValue(1.25)).toBe("1.25");
  });
});

describe("stepIntegerDraft", () => {
  it("increments, decrements, and clamps to min and max", () => {
    expect(stepIntegerDraft("1", 1, { min: 1 })).toBe("2");
    expect(stepIntegerDraft("2", -1, { min: 1 })).toBe("1");
    expect(stepIntegerDraft("1", -1, { min: 1 })).toBe("1");
    expect(stepIntegerDraft("4", 1, { min: 1, max: 4 })).toBe("4");
  });

  it("starts at min when stepping up from an empty draft", () => {
    expect(stepIntegerDraft("", 1, { min: 1 })).toBe("1");
    expect(stepIntegerDraft("", 1, { min: 2 })).toBe("2");
  });
});
