import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { isTauriRuntime } from "../db/client";

export interface CpaMonthlyXlsxRow {
  employeeName: string;
  paycheckCount: number;
  totalHoursHundredths: number;
  grossCents: number;
  ficaCents: number;
  stateTaxCents: number;
  otherDeductionsCents?: number;
  netCents: number;
}

export interface CpaMonthlyXlsxParams {
  companyName: string;
  year: number;
  month: number; // 1..12
  rows: CpaMonthlyXlsxRow[];
  stateColumnLabel?: string;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

function buildStoredZip(entries: ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0, true); // General purpose flag
    lv.setUint16(8, 0, true); // Compression method: store
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0x21, true); // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true); // Store
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true); // EOCD signature
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + endRecord.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(endRecord, pos);
  return out;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function inlineStrCell(ref: string, value: string, styleIdx: number): string {
  return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXml(
    value
  )}</t></is></c>`;
}

function numCell(ref: string, value: number, styleIdx: number): string {
  return `<c r="${ref}" s="${styleIdx}"><v>${value}</v></c>`;
}

function formulaCell(
  ref: string,
  formula: string,
  cachedValue: number,
  styleIdx: number
): string {
  return `<c r="${ref}" s="${styleIdx}"><f>${escapeXml(
    formula
  )}</f><v>${cachedValue}</v></c>`;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/**
 * Style indices in xl/styles.xml:
 *   0: Default regular
 *   1: Title bold 13pt
 *   2: Subtitle muted italic
 *   3: Header bold with light fill and bottom border
 *   4: Integer (0)
 *   5: Hours (0.00)
 *   6: Currency ("$"#,##0.00)
 *   7: Total row text bold with top thin & bottom double border + soft fill
 *   8: Total integer bold
 *   9: Total hours bold
 *  10: Total currency bold
 */
function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="0.00"/>
    <numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0.00"/>
  </numFmts>
  <fonts count="4">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><name val="Calibri"/></font>
    <font><i/><sz val="10"/><color rgb="FF555555"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE8F2EC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF4F6F8"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left/><right/><top/>
      <bottom style="medium"><color rgb="FF2E6B46"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left/><right/>
      <top style="thin"><color rgb="FF333333"/></top>
      <bottom style="double"><color rgb="FF333333"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="11">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="1" fontId="3" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="164" fontId="3" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="165" fontId="3" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>
  </cellXfs>
</styleSheet>`;
}

export function buildCpaMonthlySheetXml(params: CpaMonthlyXlsxParams): string {
  const monthName = MONTH_NAMES[params.month - 1] ?? String(params.month);
  const stateHeader = params.stateColumnLabel ?? "State Withholding";
  const includeOtherCol = params.rows.some((r) => (r.otherDeductionsCents ?? 0) > 0);
  const headers = [
    "Employee Name",
    "Paychecks",
    "Total Hours",
    "Gross Paid",
    "FICA (7.65%)",
    stateHeader,
    ...(includeOtherCol ? ["Other Deductions"] : []),
    "Net Paid",
  ];
  const lastColLetter = includeOtherCol ? "H" : "G";

  const colWidths = includeOtherCol
    ? [24, 12, 14, 15, 15, 22, 18, 15]
    : [24, 12, 14, 15, 15, 22, 15];
  const colsXml = colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join("");

  const sheetRows: string[] = [];
  sheetRows.push(`<row r="1" ht="22" customHeight="1">${inlineStrCell("A1", `${params.companyName} — CPA Monthly Payroll Summary`, 1)}</row>`);
  sheetRows.push(`<row r="2" ht="18" customHeight="1">${inlineStrCell("A2", `Pay Period Month: ${monthName} ${params.year} (grouped by Pay Date, non-voided checks only)`, 2)}</row>`);

  const headerCells = headers
    .map((h, i) => inlineStrCell(`${String.fromCharCode(65 + i)}4`, h, 3))
    .join("");
  sheetRows.push(`<row r="4" ht="24" customHeight="1">${headerCells}</row>`);

  let totalPaychecks = 0;
  let totalHoursHundredths = 0;
  let totalGrossCents = 0;
  let totalFicaCents = 0;
  let totalStateCents = 0;
  let totalOtherCents = 0;
  let totalNetCents = 0;

  const firstDataRow = 5;
  params.rows.forEach((r, idx) => {
    const rowNum = firstDataRow + idx;
    const otherCents = r.otherDeductionsCents ?? 0;
    totalPaychecks += r.paycheckCount;
    totalHoursHundredths += r.totalHoursHundredths;
    totalGrossCents += r.grossCents;
    totalFicaCents += r.ficaCents;
    totalStateCents += r.stateTaxCents;
    totalOtherCents += otherCents;
    totalNetCents += r.netCents;

    sheetRows.push(
      `<row r="${rowNum}">` +
        inlineStrCell(`A${rowNum}`, r.employeeName, 0) +
        numCell(`B${rowNum}`, r.paycheckCount, 4) +
        numCell(`C${rowNum}`, Number((r.totalHoursHundredths / 100).toFixed(2)), 5) +
        numCell(`D${rowNum}`, Number((r.grossCents / 100).toFixed(2)), 6) +
        numCell(`E${rowNum}`, Number((r.ficaCents / 100).toFixed(2)), 6) +
        numCell(`F${rowNum}`, Number((r.stateTaxCents / 100).toFixed(2)), 6) +
        (includeOtherCol
          ? numCell(`G${rowNum}`, Number((otherCents / 100).toFixed(2)), 6) +
            numCell(`H${rowNum}`, Number((r.netCents / 100).toFixed(2)), 6)
          : numCell(`G${rowNum}`, Number((r.netCents / 100).toFixed(2)), 6)) +
      `</row>`
    );
  });

  const lastDataRow = firstDataRow + params.rows.length - 1;
  const totalRowNum = firstDataRow + params.rows.length;

  if (params.rows.length > 0) {
    sheetRows.push(
      `<row r="${totalRowNum}" ht="20" customHeight="1">` +
        inlineStrCell(`A${totalRowNum}`, "Total", 7) +
        formulaCell(`B${totalRowNum}`, `SUM(B${firstDataRow}:B${lastDataRow})`, totalPaychecks, 8) +
        formulaCell(`C${totalRowNum}`, `SUM(C${firstDataRow}:C${lastDataRow})`, Number((totalHoursHundredths / 100).toFixed(2)), 9) +
        formulaCell(`D${totalRowNum}`, `SUM(D${firstDataRow}:D${lastDataRow})`, Number((totalGrossCents / 100).toFixed(2)), 10) +
        formulaCell(`E${totalRowNum}`, `SUM(E${firstDataRow}:E${lastDataRow})`, Number((totalFicaCents / 100).toFixed(2)), 10) +
        formulaCell(`F${totalRowNum}`, `SUM(F${firstDataRow}:F${lastDataRow})`, Number((totalStateCents / 100).toFixed(2)), 10) +
        (includeOtherCol
          ? formulaCell(`G${totalRowNum}`, `SUM(G${firstDataRow}:G${lastDataRow})`, Number((totalOtherCents / 100).toFixed(2)), 10) +
            formulaCell(`H${totalRowNum}`, `SUM(H${firstDataRow}:H${lastDataRow})`, Number((totalNetCents / 100).toFixed(2)), 10)
          : formulaCell(`G${totalRowNum}`, `SUM(G${firstDataRow}:G${lastDataRow})`, Number((totalNetCents / 100).toFixed(2)), 10)) +
      `</row>`
    );
  } else {
    sheetRows.push(
      `<row r="${totalRowNum}">` +
        inlineStrCell(`A${totalRowNum}`, "No finalized payroll checks for this month.", 2) +
      `</row>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>${colsXml}</cols>
  <sheetData>${sheetRows.join("")}</sheetData>
  <mergeCells count="2">
    <mergeCell ref="A1:${lastColLetter}1"/>
    <mergeCell ref="A2:${lastColLetter}2"/>
  </mergeCells>
  <pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
</worksheet>`;
}

export function buildCpaMonthlyXlsx(params: CpaMonthlyXlsxParams): Uint8Array {
  const encoder = new TextEncoder();
  const sheetTitle = `${params.year}-${String(params.month).padStart(2, "0")} Summary`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${escapeXml(sheetTitle)}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = buildStylesXml();
  const sheetXml = buildCpaMonthlySheetXml(params);

  return buildStoredZip([
    { name: "[Content_Types].xml", data: encoder.encode(contentTypesXml) },
    { name: "_rels/.rels", data: encoder.encode(rootRelsXml) },
    { name: "xl/workbook.xml", data: encoder.encode(workbookXml) },
    { name: "xl/_rels/workbook.xml.rels", data: encoder.encode(workbookRelsXml) },
    { name: "xl/styles.xml", data: encoder.encode(stylesXml) },
    { name: "xl/worksheets/sheet1.xml", data: encoder.encode(sheetXml) },
  ]);
}

export async function exportXlsxFile(
  fileName: string,
  bytes: Uint8Array
): Promise<string | null> {
  if (isTauriRuntime()) {
    const dest = await save({
      defaultPath: fileName,
      filters: [{ name: "Excel Workbook", extensions: ["xlsx"] }],
    });
    if (!dest) return null;
    await writeFile(dest, bytes);
    return dest;
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  return fileName;
}
