export interface UsState {
  code: string;
  name: string;
}

const STATE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"],
  ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"],
  ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"],
  ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"],
  ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"],
  ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"],
  ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"],
  ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"],
  ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"],
  ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"],
  ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"],
  ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"],
  ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];

export const US_STATES: ReadonlyArray<UsState> = STATE_PAIRS.map(([code, name]) => ({
  code,
  name,
}));

export function formatSsn(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 9);
  if (digits.length <= 3) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

export interface ValidationResult {
  valid: boolean;
  message?: string;
}

export function validateSsn(ssn: string): ValidationResult {
  if (!ssn.trim()) return { valid: true };
  const digits = ssn.replace(/\D/g, "");
  if (digits.length !== 9) {
    return { valid: false, message: "SSN must be 9 digits (XXX-XX-XXXX)" };
  }
  const area = digits.slice(0, 3);
  const group = digits.slice(3, 5);
  const serial = digits.slice(5, 9);
  const areaNum = Number.parseInt(area, 10);
  if (
    area === "000" ||
    area === "666" ||
    areaNum >= 900 ||
    group === "00" ||
    serial === "0000"
  ) {
    return { valid: false, message: "Invalid SSN number" };
  }
  return { valid: true, message: "Valid SSN" };
}

const INVALID_EIN_PREFIXES = new Set([
  "00", "07", "08", "09", "17", "18", "19", "28", "29",
  "49", "69", "70", "78", "79", "89", "96", "97",
]);

export function formatEin(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 9);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}-${digits.slice(2)}`;
}

export function validateEin(ein: string): ValidationResult {
  if (!ein.trim()) return { valid: true };
  const digits = ein.replace(/\D/g, "");
  if (digits.length !== 9) {
    return { valid: false, message: "EIN must be 9 digits (XX-XXXXXXX)" };
  }
  const prefix = digits.slice(0, 2);
  if (INVALID_EIN_PREFIXES.has(prefix)) {
    return { valid: false, message: "Invalid EIN prefix" };
  }
  return { valid: true, message: "Valid EIN" };
}

export function detectTaxIdKind(taxId: string): "ein" | "ssn" {
  return /^\d{3}-\d{2}-\d{4}$/.test(taxId.trim()) ? "ssn" : "ein";
}

export function validateTaxId(
  taxId: string,
  kind?: "ein" | "ssn"
): ValidationResult {
  const resolved = kind ?? detectTaxIdKind(taxId);
  return resolved === "ssn" ? validateSsn(taxId) : validateEin(taxId);
}

function normalizePhoneDigits(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    return digits.slice(1);
  }
  return digits.slice(0, 10);
}

export function formatUsPhone(raw: string): string {
  const digits = normalizePhoneDigits(raw);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

export function validateUsPhone(phone: string): ValidationResult {
  if (!phone.trim()) return { valid: true };
  const digits = normalizePhoneDigits(phone);
  if (digits.length === 10) return { valid: true };
  return { valid: false, message: "Enter a 10-digit US phone number" };
}

/**
 * Formats live currency input with thousand separators and blocks > 2 decimal places.
 * Preserves a trailing decimal point while typing (e.g. "1234." -> "1,234.").
 */
export function formatCurrencyInput(raw: string): string {
  const cleaned = raw.replace(/[^\d.]/g, "");
  if (!cleaned) return "";

  const dotIdx = cleaned.indexOf(".");
  const hasDot = dotIdx !== -1;
  const rawInt = hasDot ? cleaned.slice(0, dotIdx) : cleaned;
  const rawDec = hasDot ? cleaned.slice(dotIdx + 1).replace(/\./g, "") : "";

  let intDigits = rawInt.replace(/^0+(?=\d)/, "").slice(0, 9);
  if (!intDigits && hasDot) {
    intDigits = "0";
  }

  const withCommas = intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (!hasDot) return withCommas;
  return `${withCommas}.${rawDec.slice(0, 2)}`;
}

export const EXPENSE_CATEGORIES: ReadonlyArray<string> = [
  "Rent",
  "Utilities",
  "Contractor / Subcontractor",
  "Supplies",
  "Insurance",
  "Professional Services",
  "Repairs & Maintenance",
  "Equipment",
  "Shipping & Freight",
  "Software & Subscriptions",
  "Travel & Meals",
  "Taxes & Licenses",
  "Owner Draw",
  "Other",
];
