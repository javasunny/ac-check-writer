import { describe, expect, it } from "vitest";
import {
  amountToWords,
  formatAmountWordsForCheck,
  formatCurrency,
  MAX_CHECK_AMOUNT_CENTS,
  parseDollarsToCents,
} from "./amountToWords";

describe("amountToWords", () => {
  it("converts required edge-case amounts accurately", () => {
    expect(amountToWords(0)).toBe("Zero and 00/100");
    expect(amountToWords(5)).toBe("Zero and 05/100");
    expect(amountToWords(100)).toBe("One and 00/100");
    expect(amountToWords(1100)).toBe("Eleven and 00/100");
    expect(amountToWords(1900)).toBe("Nineteen and 00/100");
    expect(amountToWords(2000)).toBe("Twenty and 00/100");
    expect(amountToWords(2100)).toBe("Twenty-One and 00/100");
    expect(amountToWords(10000)).toBe("One Hundred and 00/100");
    expect(amountToWords(10100)).toBe("One Hundred One and 00/100");
    expect(amountToWords(100000)).toBe("One Thousand and 00/100");
    expect(amountToWords(123456)).toBe(
      "One Thousand Two Hundred Thirty-Four and 56/100"
    );
    expect(amountToWords(100000000)).toBe("One Million and 00/100");
    expect(amountToWords(MAX_CHECK_AMOUNT_CENTS)).toBe(
      "Nine Hundred Ninety-Nine Million Nine Hundred Ninety-Nine Thousand Nine Hundred Ninety-Nine and 99/100"
    );
  });

  it("appends trailing asterisks for printed checks", () => {
    expect(formatAmountWordsForCheck(123456)).toBe(
      "One Thousand Two Hundred Thirty-Four and 56/100 ***"
    );
  });

  it("rejects negative, non-integer, and over-limit amounts", () => {
    expect(() => amountToWords(-1)).toThrow(RangeError);
    expect(() => amountToWords(12.5)).toThrow(RangeError);
    expect(() => amountToWords(Number.NaN)).toThrow(RangeError);
    expect(() => amountToWords(MAX_CHECK_AMOUNT_CENTS + 1)).toThrow(RangeError);
  });
});

describe("currency helpers", () => {
  it("formats cents with commas and two decimal places", () => {
    expect(formatCurrency(0)).toBe("$0.00");
    expect(formatCurrency(5)).toBe("$0.05");
    expect(formatCurrency(123456)).toBe("$1,234.56");
    expect(formatCurrency(126672091)).toBe("$1,266,720.91");
    expect(formatCurrency(-500)).toBe("-$5.00");
  });

  it("parses dollar strings to integer cents without float errors", () => {
    expect(parseDollarsToCents("19.99")).toBe(1999);
    expect(parseDollarsToCents("$1,234.5")).toBe(123450);
    expect(parseDollarsToCents("100")).toBe(10000);
    expect(parseDollarsToCents("0.05")).toBe(5);
    expect(parseDollarsToCents("1.234")).toBeNull();
    expect(parseDollarsToCents("-5.00")).toBeNull();
    expect(parseDollarsToCents("abc")).toBeNull();
    expect(parseDollarsToCents("")).toBeNull();
  });
});
