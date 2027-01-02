import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { isTauriRuntime } from "../db/client";

const FORMULA_PREFIX_RE = /^[=+\t\r@]|^-(?!\s*\$?\d)/;

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  if (typeof value === "string" && FORMULA_PREFIX_RE.test(s)) {
    s = `'${s}`;
  }
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCsvString(
  headers: string[],
  rows: (string | number | null | undefined)[][]
): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  return lines.join("\n") + "\n";
}

export async function exportCsvFile(
  fileName: string,
  headers: string[],
  rows: (string | number | null | undefined)[][]
): Promise<string | null> {
  const content = buildCsvString(headers, rows);
  if (isTauriRuntime()) {
    const dest = await save({
      defaultPath: fileName,
      filters: [{ name: "CSV File", extensions: ["csv"] }],
    });
    if (!dest) return null;
    await writeFile(dest, new TextEncoder().encode(content));
    return dest;
  }

  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  return fileName;
}
