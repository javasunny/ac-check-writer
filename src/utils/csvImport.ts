import { parseDollarsToCents } from "./amountToWords";

export interface ParsedCheckCsvRow {
  rowNumber: number;
  checkNumber: string;
  checkDate: string; // YYYY-MM-DD
  payeeName: string;
  amountCents: number;
  memo: string;
  category?: string;
}

export interface CsvParseResult {
  rows: ParsedCheckCsvRow[];
  errors: string[];
  totalCents: number;
  uniquePayees: string[];
  maxNumericCheckNumber: number | null;
}

/**
 * RFC 4180 compliant CSV parser handling quoted fields, escaped quotes (""),
 * embedded commas, and CRLF / LF line endings.
 */
export function parseCsvMatrix(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") {
        i++;
      }
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim() !== "")) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field !== "" || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== "")) {
      rows.push(row);
    }
  }

  return rows;
}

function normalizeDate(raw: string): string | null {
  const trimmed = raw.trim();
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, "0");
    const d = isoMatch[3].padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const usMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (usMatch) {
    const m = usMatch[1].padStart(2, "0");
    const d = usMatch[2].padStart(2, "0");
    const y = usMatch[3];
    return `${y}-${m}-${d}`;
  }
  return null;
}

const REQUIRED_HEADERS = [
  "check_number",
  "check_date",
  "payee_name",
  "amount",
] as const;

export function parseChecksCsv(text: string): CsvParseResult {
  const matrix = parseCsvMatrix(text);
  if (matrix.length === 0) {
    return {
      rows: [],
      errors: ["CSV file is empty."],
      totalCents: 0,
      uniquePayees: [],
      maxNumericCheckNumber: null,
    };
  }

  const headers = matrix[0].map((h) => h.trim().toLowerCase());
  const missingHeaders = REQUIRED_HEADERS.filter((h) => !headers.includes(h));
  if (missingHeaders.length > 0) {
    return {
      rows: [],
      errors: [
        `Missing required column(s): ${missingHeaders.join(
          ", "
        )}. Expected header: check_number,check_date,payee_name,amount,memo`,
      ],
      totalCents: 0,
      uniquePayees: [],
      maxNumericCheckNumber: null,
    };
  }

  const idxNo = headers.indexOf("check_number");
  const idxDate = headers.indexOf("check_date");
  const idxPayee = headers.indexOf("payee_name");
  const idxAmt = headers.indexOf("amount");
  const idxMemo = headers.indexOf("memo");
  const idxCategory = headers.indexOf("category");

  const rows: ParsedCheckCsvRow[] = [];
  const errors: string[] = [];
  const payeeSet = new Set<string>();
  let totalCents = 0;
  let maxNumericCheckNumber: number | null = null;

  for (let i = 1; i < matrix.length; i++) {
    const cols = matrix[i];
    const rowNumber = i + 1;
    const checkNumber = (cols[idxNo] ?? "").trim();
    const rawDate = (cols[idxDate] ?? "").trim();
    const payeeName = (cols[idxPayee] ?? "").trim();
    const rawAmt = (cols[idxAmt] ?? "").trim();
    const memo = idxMemo >= 0 ? (cols[idxMemo] ?? "").trim() : "";
    const category = idxCategory >= 0 ? (cols[idxCategory] ?? "").trim() : "";

    if (!checkNumber) {
      errors.push(`Row ${rowNumber}: missing check_number.`);
      continue;
    }
    const checkDate = normalizeDate(rawDate);
    if (!checkDate) {
      errors.push(`Row ${rowNumber}: invalid check_date "${rawDate}".`);
      continue;
    }
    if (!payeeName) {
      errors.push(`Row ${rowNumber}: missing payee_name.`);
      continue;
    }
    const amountCents = parseDollarsToCents(rawAmt);
    if (amountCents === null) {
      errors.push(`Row ${rowNumber}: invalid amount "${rawAmt}".`);
      continue;
    }

    rows.push({
      rowNumber,
      checkNumber,
      checkDate,
      payeeName,
      amountCents,
      memo,
      ...(category ? { category } : {}),
    });
    totalCents += amountCents;
    payeeSet.add(payeeName);

    if (/^\d+$/.test(checkNumber)) {
      const n = Number.parseInt(checkNumber, 10);
      if (maxNumericCheckNumber === null || n > maxNumericCheckNumber) {
        maxNumericCheckNumber = n;
      }
    }
  }

  return {
    rows,
    errors,
    totalCents,
    uniquePayees: Array.from(payeeSet).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" })
    ),
    maxNumericCheckNumber,
  };
}
