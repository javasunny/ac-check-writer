import { describe, expect, it } from "vitest";
import {
  formatCurrencyInput,
  formatSsn,
  formatUsPhone,
  US_STATES,
  validateSsn,
  validateUsPhone,
} from "./formatters";

describe("US_STATES", () => {
  it("contains 50 states plus DC", () => {
    expect(US_STATES.length).toBe(51);
    expect(US_STATES.find((s) => s.code === "IL")?.name).toBe("Illinois");
    expect(US_STATES.find((s) => s.code === "DC")?.name).toBe("District of Columbia");
  });
});

describe("formatSsn", () => {
  it("progressively adds hyphens and caps at 9 digits", () => {
    expect(formatSsn("")).toBe("");
    expect(formatSsn("12")).toBe("12");
    expect(formatSsn("123")).toBe("123");
    expect(formatSsn("1234")).toBe("123-4");
    expect(formatSsn("12345")).toBe("123-45");
    expect(formatSsn("123456")).toBe("123-45-6");
    expect(formatSsn("123456789")).toBe("123-45-6789");
    expect(formatSsn("123-45-678900")).toBe("123-45-6789");
  });
});

describe("validateSsn", () => {
  it("accepts empty and valid SSNs", () => {
    expect(validateSsn("").valid).toBe(true);
    expect(validateSsn("   ").valid).toBe(true);
    expect(validateSsn("123-45-6789")).toEqual({ valid: true, message: "Valid SSN" });
  });

  it("rejects incomplete and SSA-invalid SSNs", () => {
    expect(validateSsn("123-45-678").valid).toBe(false);
    expect(validateSsn("000-12-3456").valid).toBe(false);
    expect(validateSsn("666-12-3456").valid).toBe(false);
    expect(validateSsn("900-12-3456").valid).toBe(false);
    expect(validateSsn("123-00-3456").valid).toBe(false);
    expect(validateSsn("123-45-0000").valid).toBe(false);
  });
});

describe("formatUsPhone", () => {
  it("progressively formats US phone numbers and strips leading country code 1", () => {
    expect(formatUsPhone("")).toBe("");
    expect(formatUsPhone("312")).toBe("312");
    expect(formatUsPhone("3125")).toBe("(312) 5");
    expect(formatUsPhone("312555")).toBe("(312) 555");
    expect(formatUsPhone("3125551")).toBe("(312) 555-1");
    expect(formatUsPhone("3125551234")).toBe("(312) 555-1234");
    expect(formatUsPhone("1-312-555-1234")).toBe("(312) 555-1234");
    expect(formatUsPhone("+1 (312) 555-1234")).toBe("(312) 555-1234");
  });
});

describe("validateUsPhone", () => {
  it("accepts empty and 10-digit numbers", () => {
    expect(validateUsPhone("").valid).toBe(true);
    expect(validateUsPhone("(312) 555-1234").valid).toBe(true);
    expect(validateUsPhone("13125551234").valid).toBe(true);
  });

  it("rejects non-10-digit numbers", () => {
    expect(validateUsPhone("312-555").valid).toBe(false);
    expect(validateUsPhone("(312) 555-123").valid).toBe(false);
  });
});

describe("formatCurrencyInput", () => {
  it("adds thousand separators and blocks more than 2 decimal places", () => {
    expect(formatCurrencyInput("")).toBe("");
    expect(formatCurrencyInput("abc")).toBe("");
    expect(formatCurrencyInput("1234567")).toBe("1,234,567");
    expect(formatCurrencyInput("1234.")).toBe("1,234.");
    expect(formatCurrencyInput(".5")).toBe("0.5");
    expect(formatCurrencyInput("1234.567")).toBe("1,234.56");
    expect(formatCurrencyInput("$12,345.6789")).toBe("12,345.67");
    expect(formatCurrencyInput("100.2.34")).toBe("100.23");
    expect(formatCurrencyInput("00042.5")).toBe("42.5");
  });
});
