import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { LayoutKey } from "../db/types";
import {
  CHECK_LAYOUTS,
  MICR_BASELINE_OFFSET_PT,
  MICR_CLEAR_BAND_PT,
  PAGE_HEIGHT_PT,
  PAGE_WIDTH_PT,
} from "./layouts";

const BLUE = rgb(0.11, 0.35, 0.78);
const RED = rgb(0.8, 0.15, 0.15);
const GRAY = rgb(0.45, 0.48, 0.52);

export interface CalibrationPdfOptions {
  layoutKey: LayoutKey;
  offsetXPt: number;
  offsetYPt: number;
}

/**
 * Generates a US Letter calibration sheet with inch & 1/8-inch rulers,
 * slot boundaries, field crosshairs, and MICR clear-band markers.
 */
export async function renderCalibrationPdf(
  options: CalibrationPdfOptions
): Promise<Uint8Array> {
  const { layoutKey, offsetXPt, offsetYPt } = options;
  const layout = CHECK_LAYOUTS[layoutKey];

  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([PAGE_WIDTH_PT, PAGE_HEIGHT_PT]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Outer inch rulers (top edge & left edge)
  const eighthPt = 9; // 72 / 8
  for (let i = 0; i <= 8.5 * 8; i++) {
    const x = i * eighthPt;
    if (x > PAGE_WIDTH_PT) break;
    const isInch = i % 8 === 0;
    const isHalf = i % 4 === 0;
    const len = isInch ? 16 : isHalf ? 10 : 5;
    page.drawLine({
      start: { x, y: PAGE_HEIGHT_PT },
      end: { x, y: PAGE_HEIGHT_PT - len },
      thickness: isInch ? 0.8 : 0.4,
      color: GRAY,
    });
    if (isInch && i > 0) {
      page.drawText(`${i / 8}"`, {
        x: x + 2,
        y: PAGE_HEIGHT_PT - 14,
        size: 6.5,
        font,
        color: GRAY,
      });
    }
  }

  for (let i = 0; i <= 11 * 8; i++) {
    const y = PAGE_HEIGHT_PT - i * eighthPt;
    if (y < 0) break;
    const isInch = i % 8 === 0;
    const isHalf = i % 4 === 0;
    const len = isInch ? 16 : isHalf ? 10 : 5;
    page.drawLine({
      start: { x: 0, y },
      end: { x: len, y },
      thickness: isInch ? 0.8 : 0.4,
      color: GRAY,
    });
    if (isInch && i > 0) {
      page.drawText(`${i / 8}"`, {
        x: 18,
        y: y - 2,
        size: 6.5,
        font,
        color: GRAY,
      });
    }
  }

  // Instruction banner
  page.drawText(`CALIBRATION TEST SHEET — Layout: ${layout.label}`, {
    x: 42,
    y: PAGE_HEIGHT_PT - 34,
    size: 10,
    font: fontBold,
    color: BLUE,
  });
  page.drawText(
    `Applied Offset: X = ${offsetXPt.toFixed(1)} pt, Y = ${offsetYPt.toFixed(1)} pt  (72 pt = 1 inch)  |  PRINT AT ACTUAL SIZE (100% SCALE)`,
    {
      x: 42,
      y: PAGE_HEIGHT_PT - 48,
      size: 7.5,
      font,
      color: RED,
    }
  );

  // Helper for crosshairs
  const drawCrosshair = (x: number, y: number, label: string, color = BLUE) => {
    page.drawLine({
      start: { x: x - 6, y },
      end: { x: x + 6, y },
      thickness: 0.6,
      color,
    });
    page.drawLine({
      start: { x, y: y - 6 },
      end: { x, y: y + 6 },
      thickness: 0.6,
      color,
    });
    page.drawText(label, { x: x + 8, y: y + 2, size: 6.5, font, color });
  };

  // Draw check slots
  const f = layout.fields;
  layout.checkSlots.forEach((slot, idx) => {
    const sy = slot.yBottom + offsetYPt;
    const sx = offsetXPt;

    // Check slot border
    page.drawRectangle({
      x: 18 + sx,
      y: sy,
      width: PAGE_WIDTH_PT - 36,
      height: slot.height,
      borderColor: BLUE,
      borderWidth: 0.8,
      borderDashArray: [4, 3],
    });

    page.drawText(`Check Slot ${idx + 1} (${layout.key})`, {
      x: 24 + sx,
      y: sy + slot.height - 12,
      size: 7,
      font: fontBold,
      color: BLUE,
    });

    // MICR 5/8" clear band top boundary
    page.drawLine({
      start: { x: 18 + sx, y: sy + MICR_CLEAR_BAND_PT },
      end: { x: PAGE_WIDTH_PT - 18 + sx, y: sy + MICR_CLEAR_BAND_PT },
      thickness: 0.6,
      color: RED,
      dashArray: [3, 2],
    });
    page.drawText(`MICR Clear Band Top (5/8" = ${MICR_CLEAR_BAND_PT} pt)`, {
      x: 24 + sx,
      y: sy + MICR_CLEAR_BAND_PT + 3,
      size: 6,
      font,
      color: RED,
    });

    // MICR 3/16" baseline
    page.drawLine({
      start: { x: 18 + sx, y: sy + MICR_BASELINE_OFFSET_PT },
      end: { x: PAGE_WIDTH_PT - 18 + sx, y: sy + MICR_BASELINE_OFFSET_PT },
      thickness: 0.9,
      color: RED,
    });
    page.drawText(`MICR Baseline (3/16" = ${MICR_BASELINE_OFFSET_PT} pt)`, {
      x: 380 + sx,
      y: sy + MICR_BASELINE_OFFSET_PT + 3,
      size: 6,
      font,
      color: RED,
    });

    // Key field crosshairs
    drawCrosshair(f.date.x + sx, sy + f.date.yOffset, "Date");
    drawCrosshair(f.payeeName.x + sx, sy + f.payeeName.yOffset, "Payee Name");
    drawCrosshair(
      f.amountBox.x + sx,
      sy + f.amountNumeric.yOffset,
      "Amount Box"
    );
    drawCrosshair(
      f.amountWords.x + sx,
      sy + f.amountWords.yOffset,
      "Amount Words"
    );
    drawCrosshair(f.memo.x + sx, sy + f.memo.yOffset, "Memo");
    drawCrosshair(f.micrLine.x + sx, sy + f.micrLine.yOffset, "MICR Start", RED);
  });

  // Draw stub slot outlines for reference
  for (const stub of layout.stubSlots) {
    page.drawRectangle({
      x: 18 + offsetXPt,
      y: stub.yBottom + offsetYPt,
      width: PAGE_WIDTH_PT - 36,
      height: stub.height,
      borderColor: GRAY,
      borderWidth: 0.5,
      borderDashArray: [2, 2],
    });
    page.drawText(`Stub: ${stub.label}`, {
      x: 24 + offsetXPt,
      y: stub.yBottom + offsetYPt + stub.height - 14,
      size: 7.5,
      font,
      color: GRAY,
    });
  }

  return pdfDoc.save();
}
