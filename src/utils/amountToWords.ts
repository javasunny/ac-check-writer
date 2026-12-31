export const MAX_CHECK_AMOUNT_CENTS = 99_999_999_999; // $999,999,999.99

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];

const TENS = [
  "",
  "",
  "Twenty",
  "Thirty",
  "Forty",
  "Fifty",
  "Sixty",
  "Seventy",
  "Eighty",
  "Ninety",
];

function underThousandToWords(n: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;

  if (hundreds > 0) {
    parts.push(`${ONES[hundreds]} Hundred`);
  }

  if (rem >= 20) {
    const tens = Math.floor(rem / 10);
    const ones = rem % 10;
    parts.push(ones > 0 ? `${TENS[tens]}-${ONES[ones]}` : TENS[tens]);
  } else if (rem > 0) {
    parts.push(ONES[rem]);
  }

  return parts.join(" ");
}

function integerDollarsToWords(dollars: number): string {
  if (dollars === 0) {
    return "Zero";
  }

  const parts: string[] = [];
  const millions = Math.floor(dollars / 1_000_000);
  const thousands = Math.floor((dollars % 1_000_000) / 1_000);
  const remainder = dollars % 1_000;

  if (millions > 0) {
    parts.push(`${underThousandToWords(millions)} Million`);
  }
  if (thousands > 0) {
    parts.push(`${underThousandToWords(thousands)} Thousand`);
  }
  if (remainder > 0) {
    parts.push(underThousandToWords(remainder));
  }

  return parts.join(" ");
}

/**
 * Converts integer cents to standard US check wording:
 * e.g. 123456 -> "One Thousand Two Hundred Thirty-Four and 56/100"
 */
export function amountToWords(cents: number): string {
  if (!Number.isInteger(cents)) {
    throw new RangeError(`Amount must be an integer number of cents, got ${cents}`);
  }
  if (cents < 0) {
    throw new RangeError(`Amount cannot be negative, got ${cents}`);
  }
  if (cents > MAX_CHECK_AMOUNT_CENTS) {
    throw new RangeError(
      `Amount exceeds maximum supported value (${MAX_CHECK_AMOUNT_CENTS} cents)`
    );
  }

  const dollars = Math.floor(cents / 100);
  const fractional = cents % 100;
  const fractionalStr = String(fractional).padStart(2, "0");

  return `${integerDollarsToWords(dollars)} and ${fractionalStr}/100`;
}

export function formatAmountWordsForCheck(cents: number): string {
  return `${amountToWords(cents)} ***`;
}

/**
 * Formats integer cents as US currency string, e.g. 123456 -> "$1,234.56"
 */
export function formatCurrency(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const dollars = Math.floor(abs / 100);
  const fractional = String(abs % 100).padStart(2, "0");
  const withCommas = dollars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}$${withCommas}.${fractional}`;
}

/**
 * Parses a dollar string (e.g. "1,234.56", "$50", "0.05") into integer cents
 * using pure string arithmetic to avoid floating-point rounding bugs.
 */
export function parseDollarsToCents(input: string): number | null {
  const cleaned = input.trim().replace(/[$,\s]/g, "");
  if (!cleaned) {
    return null;
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) {
    return null;
  }
  const dollars = Number.parseInt(match[1], 10);
  const centsPart = (match[2] ?? "").padEnd(2, "0");
  const cents = Number.parseInt(centsPart || "0", 10);
  const total = dollars * 100 + cents;
  if (!Number.isSafeInteger(total) || total > MAX_CHECK_AMOUNT_CENTS) {
    return null;
  }
  return total;
}
