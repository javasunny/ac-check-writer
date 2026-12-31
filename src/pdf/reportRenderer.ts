import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

export interface ReportTableColumn {
  header: string;
  width: number;
  align?: "left" | "right";
}

export interface RenderReportPdfInput {
  title: string;
  subtitle?: string;
  columns: ReportTableColumn[];
  rows: string[][];
  footerSummary?: string;
}

const PAGE_W = 792; // Landscape US Letter
const PAGE_H = 612;
const MARGIN = 36;

function truncate(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let s = text;
  while (s.length > 0 && font.widthOfTextAtSize(`${s}...`, size) > maxWidth) {
    s = s.slice(0, -1);
  }
  return `${s}...`;
}

export async function renderReportPdf(input: RenderReportPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const rowHeight = 16;
  const startYFirst = PAGE_H - MARGIN - 48;
  const startYNext = PAGE_H - MARGIN - 28;
  const bottomLimit = MARGIN + 24;

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let pageNumber = 1;

  const drawHeader = (isFirst: boolean) => {
    page.drawText(input.title, {
      x: MARGIN,
      y: PAGE_H - MARGIN - 12,
      size: isFirst ? 14 : 11,
      font: fontBold,
      color: rgb(0.08, 0.1, 0.14),
    });
    if (isFirst && input.subtitle) {
      page.drawText(input.subtitle, {
        x: MARGIN,
        y: PAGE_H - MARGIN - 27,
        size: 8.5,
        font,
        color: rgb(0.38, 0.41, 0.47),
      });
    }
    const pageTag = `Page ${pageNumber}`;
    page.drawText(pageTag, {
      x: PAGE_W - MARGIN - font.widthOfTextAtSize(pageTag, 8),
      y: PAGE_H - MARGIN - 12,
      size: 8,
      font,
      color: rgb(0.45, 0.48, 0.54),
    });

    const hy = isFirst ? startYFirst : startYNext;
    let x = MARGIN;
    page.drawRectangle({
      x: MARGIN,
      y: hy - 4,
      width: PAGE_W - MARGIN * 2,
      height: 16,
      color: rgb(0.95, 0.96, 0.98),
    });
    for (const col of input.columns) {
      const text = truncate(col.header, fontBold, 8, col.width - 6);
      const drawX =
        col.align === "right"
          ? x + col.width - 4 - fontBold.widthOfTextAtSize(text, 8)
          : x + 4;
      page.drawText(text, {
        x: drawX,
        y: hy,
        size: 8,
        font: fontBold,
        color: rgb(0.15, 0.18, 0.24),
      });
      x += col.width;
    }
    return hy - 18;
  };

  let y = drawHeader(true);

  for (const row of input.rows) {
    if (y < bottomLimit) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      pageNumber++;
      y = drawHeader(false);
    }

    let x = MARGIN;
    for (let i = 0; i < input.columns.length; i++) {
      const col = input.columns[i];
      const text = truncate(row[i] ?? "", font, 7.8, col.width - 6);
      const drawX =
        col.align === "right"
          ? x + col.width - 4 - font.widthOfTextAtSize(text, 7.8)
          : x + 4;
      page.drawText(text, {
        x: drawX,
        y,
        size: 7.8,
        font,
        color: rgb(0.12, 0.14, 0.18),
      });
      x += col.width;
    }
    page.drawLine({
      start: { x: MARGIN, y: y - 4 },
      end: { x: PAGE_W - MARGIN, y: y - 4 },
      thickness: 0.3,
      color: rgb(0.86, 0.88, 0.91),
    });
    y -= rowHeight;
  }

  if (input.footerSummary) {
    if (y < bottomLimit) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      pageNumber++;
      y = PAGE_H - MARGIN - 20;
    }
    page.drawText(input.footerSummary, {
      x: MARGIN,
      y: y - 6,
      size: 9,
      font: fontBold,
      color: rgb(0.08, 0.1, 0.14),
    });
  }

  return doc.save();
}
