import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { EmployeeYtdSummary } from "../db/payroll";
import type { LayoutKey, PrintMode } from "../db/types";
import type { ComputedPaycheck } from "../payroll/computePaycheck";
import { formatHoursHundredths } from "../payroll/computePaycheck";
import { amountToWords, formatCurrency } from "../utils/amountToWords";
import { formatUsPhone } from "../utils/formatters";
import { maskSsn } from "../utils/masking";
import {
  drawVoidWatermark,
  fillAmountWordsWithStars,
  formatDisplayDate,
  type CheckRenderBank,
  type CheckRenderPayer,
} from "./checkRenderer";
import { CHECK_LAYOUTS, PAGE_HEIGHT_PT, PAGE_WIDTH_PT, type TextSlot } from "./layouts";
import { formatMicrLine } from "./micr";

export interface PayrollCheckRenderItem {
  checkNumber: string;
  checkDate: string;
  periodStart: string;
  periodEnd: string;
  employeeName: string;
  employeeSsn: string;
  memo?: string;
  computed: ComputedPaycheck;
  ytd: EmployeeYtdSummary;
  isVoided?: boolean;
}

export interface RenderPayrollChecksPdfInput {
  layoutKey: LayoutKey; // check-top | check-middle | check-bottom
  printMode: PrintMode;
  offsetXPt?: number;
  offsetYPt?: number;
  payer: CheckRenderPayer;
  bank: CheckRenderBank;
  items: PayrollCheckRenderItem[];
  micrFontBytes?: Uint8Array;
  signatureImageBytes?: Uint8Array;
  signatureImageMime?: "image/png" | "image/jpeg";
  logoImageBytes?: Uint8Array;
  logoImageMime?: "image/png" | "image/jpeg";
}

const BLACK = rgb(0, 0, 0);
const DARK = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.38, 0.42, 0.47);
const RULE = rgb(0.55, 0.58, 0.63);
const LIGHT_RULE = rgb(0.84, 0.86, 0.89);

function fitText(text: string, font: PDFFont, fontSize: number, maxWidth?: number): string {
  if (!maxWidth || !text) return text;
  if (font.widthOfTextAtSize(text, fontSize) <= maxWidth) return text;
  let s = text;
  while (s.length > 0 && font.widthOfTextAtSize(`${s}...`, fontSize) > maxWidth) {
    s = s.slice(0, -1);
  }
  return `${s}...`;
}

function drawSlotText(
  page: PDFPage,
  text: string,
  slot: TextSlot,
  slotBottomY: number,
  font: PDFFont,
  color = DARK,
  ox = 0,
  oy = 0
): void {
  if (!text) return;
  const fitted = fitText(text, font, slot.fontSize, slot.maxWidth);
  const w = font.widthOfTextAtSize(fitted, slot.fontSize);
  const x = slot.align === "right" ? slot.x - w + ox : slot.x + ox;
  const y = slotBottomY + slot.yOffset + oy;
  page.drawText(fitted, { x, y, size: slot.fontSize, font, color });
}

function drawPayrollCheckFace(
  page: PDFPage,
  params: {
    item: PayrollCheckRenderItem;
    layoutKey: LayoutKey;
    slotBottomY: number;
    slotHeight: number;
    printMode: PrintMode;
    ox: number;
    oy: number;
    payer: CheckRenderPayer;
    bank: CheckRenderBank;
    fontRegular: PDFFont;
    fontBold: PDFFont;
    micrFont: PDFFont | null;
    signatureImage: PDFImage | null;
    logoImage: PDFImage | null;
  }
): void {
  const {
    item,
    layoutKey,
    slotBottomY,
    slotHeight,
    printMode,
    ox,
    oy,
    payer,
    bank,
    fontRegular,
    fontBold,
    micrFont,
    signatureImage,
    logoImage,
  } = params;
  const f = CHECK_LAYOUTS[layoutKey].fields;

  if (printMode === "blank") {
    let payerOffsetX = 0;
    if (logoImage) {
      const dims = logoImage.scaleToFit(34, 26);
      page.drawImage(logoImage, {
        x: f.payerName.x + ox,
        y: slotBottomY + f.payerName.yOffset - 16 + oy + (26 - dims.height) / 2,
        width: dims.width,
        height: dims.height,
      });
      payerOffsetX = dims.width + 8;
    }

    const shiftSlot = (slot: TextSlot): TextSlot => ({
      ...slot,
      x: slot.x + payerOffsetX,
      maxWidth: slot.maxWidth ? Math.max(80, slot.maxWidth - payerOffsetX) : undefined,
    });

    drawSlotText(page, payer.name, shiftSlot(f.payerName), slotBottomY, fontBold, BLACK, ox, oy);
    if (payer.addressLine1) {
      drawSlotText(page, payer.addressLine1, shiftSlot(f.payerAddress), slotBottomY, fontRegular, DARK, ox, oy);
    }
    const addrSecond = [payer.addressLine2, payer.cityStateZip].filter(Boolean).join(", ");
    if (addrSecond) {
      drawSlotText(
        page,
        addrSecond,
        shiftSlot({ ...f.payerAddress, yOffset: f.payerAddress.yOffset - 10 }),
        slotBottomY,
        fontRegular,
        DARK,
        ox,
        oy
      );
    }
    if (payer.phone) {
      const formattedPhone = formatUsPhone(payer.phone) || payer.phone;
      drawSlotText(page, formattedPhone, shiftSlot(f.payerPhone), slotBottomY, fontRegular, MUTED, ox, oy);
    }

    drawSlotText(page, bank.bankName, f.bankName, slotBottomY, fontBold, DARK, ox, oy);
    if (bank.bankAddress) {
      drawSlotText(page, bank.bankAddress, f.bankAddress, slotBottomY, fontRegular, MUTED, ox, oy);
    }
    const rawNo = item.checkNumber.trim();
    const displayCheckNumber = /^no\.?\s*/i.test(rawNo) ? rawNo : `No. ${rawNo}`;
    drawSlotText(page, displayCheckNumber, f.checkNumber, slotBottomY, fontBold, BLACK, ox, oy);
    if (bank.fractionalNumber?.trim()) {
      drawSlotText(
        page,
        bank.fractionalNumber.trim(),
        {
          x: f.checkNumber.x,
          yOffset: f.checkNumber.yOffset - 12,
          fontSize: 7.5,
          align: "right",
        },
        slotBottomY,
        fontRegular,
        MUTED,
        ox,
        oy
      );
    }
    if (payer.voidAfterDays && payer.voidAfterDays > 0) {
      drawSlotText(
        page,
        `VOID AFTER ${payer.voidAfterDays} DAYS`,
        {
          x: 576,
          yOffset: 103,
          fontSize: 6.5,
          align: "right",
        },
        slotBottomY,
        fontBold,
        MUTED,
        ox,
        oy
      );
    }

    drawSlotText(page, "DATE", f.dateLabel, slotBottomY, fontRegular, MUTED, ox, oy);
    drawSlotText(page, "PAY TO THE", f.payToLabel, slotBottomY, fontRegular, MUTED, ox, oy);
    drawSlotText(
      page,
      "ORDER OF",
      { ...f.payToLabel, yOffset: f.payToLabel.yOffset - 9 },
      slotBottomY,
      fontRegular,
      MUTED,
      ox,
      oy
    );
    page.drawLine({
      start: { x: f.payeeLine.x1 + ox, y: slotBottomY + f.payeeLine.yOffset1 + oy },
      end: { x: f.payeeLine.x2 + ox, y: slotBottomY + f.payeeLine.yOffset2 + oy },
      thickness: f.payeeLine.thickness ?? 0.7,
      color: RULE,
    });
    page.drawRectangle({
      x: f.amountBox.x + ox,
      y: slotBottomY + f.amountBox.yOffset + oy,
      width: f.amountBox.width,
      height: f.amountBox.height,
      borderColor: RULE,
      borderWidth: 0.7,
    });
    page.drawText("$", {
      x: f.amountBox.x + ox - 9,
      y: slotBottomY + f.amountNumeric.yOffset + oy,
      size: 11,
      font: fontBold,
      color: DARK,
    });
    page.drawLine({
      start: { x: f.amountWordsLine.x1 + ox, y: slotBottomY + f.amountWordsLine.yOffset1 + oy },
      end: { x: f.amountWordsLine.x2 + ox, y: slotBottomY + f.amountWordsLine.yOffset2 + oy },
      thickness: f.amountWordsLine.thickness ?? 0.7,
      color: RULE,
    });
    drawSlotText(page, "DOLLARS", f.dollarsLabel, slotBottomY, fontRegular, MUTED, ox, oy);
    drawSlotText(page, "MEMO", f.memoLabel, slotBottomY, fontRegular, MUTED, ox, oy);
    page.drawLine({
      start: { x: f.memoLine.x1 + ox, y: slotBottomY + f.memoLine.yOffset1 + oy },
      end: { x: f.memoLine.x2 + ox, y: slotBottomY + f.memoLine.yOffset2 + oy },
      thickness: f.memoLine.thickness ?? 0.7,
      color: RULE,
    });
    page.drawLine({
      start: { x: f.signatureLine.x1 + ox, y: slotBottomY + f.signatureLine.yOffset1 + oy },
      end: { x: f.signatureLine.x2 + ox, y: slotBottomY + f.signatureLine.yOffset2 + oy },
      thickness: f.signatureLine.thickness ?? 0.8,
      color: DARK,
    });
    page.drawText("AUTHORIZED SIGNATURE", {
      x: f.signatureLine.x1 + ox + 42,
      y: slotBottomY + f.signatureLine.yOffset1 + oy - 10,
      size: 6.5,
      font: fontRegular,
      color: MUTED,
    });

    if (micrFont) {
      const micr = formatMicrLine({
        profileType: "company",
        routingNumber: bank.routingNumber,
        accountNumber: bank.accountNumber,
        checkNumber: item.checkNumber,
      });
      drawSlotText(page, micr, f.micrLine, slotBottomY, micrFont, BLACK, ox, oy);
    }
  }

  drawSlotText(page, formatDisplayDate(item.checkDate), f.date, slotBottomY, fontRegular, BLACK, ox, oy);
  drawSlotText(page, item.employeeName, f.payeeName, slotBottomY, fontBold, BLACK, ox, oy);
  drawSlotText(
    page,
    `***${formatCurrency(item.computed.netCents).replace(/^\$/, "")}`,
    f.amountNumeric,
    slotBottomY,
    fontBold,
    BLACK,
    ox,
    oy
  );
  drawSlotText(
    page,
    fillAmountWordsWithStars(
      amountToWords(item.computed.netCents),
      fontRegular,
      f.amountWords.fontSize,
      f.amountWords.maxWidth ?? 492
    ),
    f.amountWords,
    slotBottomY,
    fontRegular,
    BLACK,
    ox,
    oy
  );
  const memoText =
    item.memo ||
    `Payroll ${formatDisplayDate(item.periodStart)} - ${formatDisplayDate(item.periodEnd)}`;
  drawSlotText(page, memoText, f.memo, slotBottomY, fontRegular, BLACK, ox, oy);

  if (signatureImage) {
    const dims = signatureImage.scaleToFit(f.signatureImage.width, f.signatureImage.height);
    const sigX = f.signatureImage.x + ox + (f.signatureImage.width - dims.width) / 2;
    const sigY = slotBottomY + f.signatureImage.yOffset + oy;
    page.drawImage(signatureImage, { x: sigX, y: sigY, width: dims.width, height: dims.height });
  }

  if (item.isVoided) {
    drawVoidWatermark(page, slotBottomY, slotHeight, fontBold, ox, oy);
  }
}

function drawRight(
  page: PDFPage,
  text: string,
  rightX: number,
  y: number,
  size: number,
  font: PDFFont,
  color = DARK
): void {
  const w = font.widthOfTextAtSize(text, size);
  page.drawText(text, { x: rightX - w, y, size, font, color });
}

function drawPayrollStub(
  page: PDFPage,
  params: {
    stubLabel: string;
    stubBottomY: number;
    stubHeight: number;
    ox: number;
    oy: number;
    payer: CheckRenderPayer;
    item: PayrollCheckRenderItem;
    fontRegular: PDFFont;
    fontBold: PDFFont;
  }
): void {
  const { stubLabel, stubBottomY, stubHeight, ox, oy, payer, item, fontRegular, fontBold } =
    params;
  const topY = stubBottomY + stubHeight + oy;
  const leftX = 36 + ox;
  const midX = 312 + ox;
  const rightX = 576 + ox;

  page.drawLine({
    start: { x: leftX, y: topY - 10 },
    end: { x: rightX, y: topY - 10 },
    thickness: 0.6,
    color: RULE,
  });

  // Header row
  page.drawText(`${payer.name} — PAY STUB (${stubLabel})`, {
    x: leftX,
    y: topY - 24,
    size: 9.5,
    font: fontBold,
    color: BLACK,
  });
  drawRight(page, `Check #: ${item.checkNumber}`, rightX, topY - 24, 9.5, fontBold, BLACK);

  const infoY = topY - 38;
  page.drawText(`Employee: ${item.employeeName}`, {
    x: leftX,
    y: infoY,
    size: 8,
    font: fontBold,
    color: DARK,
  });
  page.drawText(`SSN: ${maskSsn(item.employeeSsn) || "—"}`, {
    x: leftX + 195,
    y: infoY,
    size: 8,
    font: fontRegular,
    color: MUTED,
  });
  drawRight(
    page,
    `Period: ${formatDisplayDate(item.periodStart)} – ${formatDisplayDate(item.periodEnd)}   |   Pay Date: ${formatDisplayDate(item.checkDate)}`,
    rightX,
    infoY,
    7.8,
    fontRegular,
    MUTED
  );

  // Two-column tables: Earnings (left) & Deductions (right)
  const headerY = topY - 58;
  page.drawLine({
    start: { x: leftX, y: headerY + 11 },
    end: { x: rightX, y: headerY + 11 },
    thickness: 0.5,
    color: RULE,
  });

  // Earnings headers
  page.drawText("EARNINGS", { x: leftX, y: headerY, size: 7.5, font: fontBold, color: DARK });
  drawRight(page, "HRS", leftX + 128, headerY, 7, fontBold, MUTED);
  drawRight(page, "RATE", leftX + 170, headerY, 7, fontBold, MUTED);
  drawRight(page, "CURRENT", leftX + 218, headerY, 7, fontBold, MUTED);
  drawRight(page, "YTD", midX - 10, headerY, 7, fontBold, MUTED);

  // Deductions headers
  page.drawText("DEDUCTIONS", { x: midX + 6, y: headerY, size: 7.5, font: fontBold, color: DARK });
  drawRight(page, "CURRENT", rightX - 64, headerY, 7, fontBold, MUTED);
  drawRight(page, "YTD", rightX, headerY, 7, fontBold, MUTED);

  page.drawLine({
    start: { x: leftX, y: headerY - 4 },
    end: { x: rightX, y: headerY - 4 },
    thickness: 0.5,
    color: LIGHT_RULE,
  });

  // Vertical divider
  const summaryY = stubBottomY + oy + 42;
  page.drawLine({
    start: { x: midX, y: headerY + 10 },
    end: { x: midX, y: summaryY + 8 },
    thickness: 0.5,
    color: LIGHT_RULE,
  });

  // Collect earnings rows (include YTD-only items if any)
  const earningLabels = Array.from(
    new Set([
      ...item.computed.earnings.map((e) => e.label),
      ...Object.keys(item.ytd.earningsByLabel),
    ])
  ).slice(0, 8);

  let ey = headerY - 16;
  for (const label of earningLabels) {
    const cur = item.computed.earnings.find((e) => e.label === label);
    const ytdAmt = item.ytd.earningsByLabel[label] ?? cur?.amountCents ?? 0;
    page.drawText(fitText(label, fontRegular, 7.5, 92), {
      x: leftX,
      y: ey,
      size: 7.5,
      font: fontRegular,
      color: DARK,
    });
    if (cur && cur.hoursHundredths > 0) {
      drawRight(page, formatHoursHundredths(cur.hoursHundredths), leftX + 128, ey, 7.5, fontRegular);
      drawRight(page, formatCurrency(cur.rateCents), leftX + 170, ey, 7.5, fontRegular);
    }
    drawRight(page, cur ? formatCurrency(cur.amountCents) : "$0.00", leftX + 218, ey, 7.5, fontRegular);
    drawRight(page, formatCurrency(ytdAmt), midX - 10, ey, 7.5, fontRegular, MUTED);
    ey -= 13;
  }

  // Collect deductions rows
  const dedLabels = Array.from(
    new Set([
      ...item.computed.deductions.map((d) => d.label),
      ...Object.keys(item.ytd.deductionsByLabel),
    ])
  ).slice(0, 8);

  let dy = headerY - 16;
  for (const label of dedLabels) {
    const cur = item.computed.deductions.find((d) => d.label === label);
    const ytdAmt = item.ytd.deductionsByLabel[label] ?? cur?.amountCents ?? 0;
    page.drawText(fitText(label, fontRegular, 7.5, 130), {
      x: midX + 6,
      y: dy,
      size: 7.5,
      font: fontRegular,
      color: DARK,
    });
    drawRight(page, cur ? formatCurrency(cur.amountCents) : "$0.00", rightX - 64, dy, 7.5, fontRegular);
    drawRight(page, formatCurrency(ytdAmt), rightX, dy, 7.5, fontRegular, MUTED);
    dy -= 13;
  }

  // Summary bar at bottom of stub
  page.drawRectangle({
    x: leftX,
    y: stubBottomY + oy + 12,
    width: rightX - leftX,
    height: 30,
    color: rgb(0.96, 0.97, 0.98),
    borderColor: RULE,
    borderWidth: 0.5,
  });

  const cols: [string, string, string, number][] = [
    ["GROSS PAY", formatCurrency(item.computed.grossCents), formatCurrency(item.ytd.grossCents), leftX + 10],
    ["TOTAL DEDUCTIONS", formatCurrency(item.computed.totalDeductionsCents), formatCurrency(item.ytd.totalDeductionsCents), leftX + 185],
    ["NET PAY", formatCurrency(item.computed.netCents), formatCurrency(item.ytd.netCents), leftX + 375],
  ];

  for (const [label, curVal, ytdVal, x] of cols) {
    page.drawText(label, { x, y: stubBottomY + oy + 31, size: 6.5, font: fontBold, color: MUTED });
    page.drawText(`Current: ${curVal}`, {
      x,
      y: stubBottomY + oy + 19,
      size: 8.2,
      font: fontBold,
      color: label === "NET PAY" ? BLACK : DARK,
    });
    page.drawText(`YTD: ${ytdVal}`, {
      x: x + 92,
      y: stubBottomY + oy + 19,
      size: 7.5,
      font: fontRegular,
      color: MUTED,
    });
  }
}

export async function renderPayrollChecksPdf(
  input: RenderPayrollChecksPdfInput
): Promise<Uint8Array> {
  if (input.items.length === 0) {
    throw new Error("At least one payroll check is required.");
  }

  const layout = CHECK_LAYOUTS[input.layoutKey];
  const ox = input.offsetXPt ?? 0;
  const oy = input.offsetYPt ?? 0;

  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  let micrFont: PDFFont | null = null;
  if (input.printMode === "blank" && input.micrFontBytes) {
    micrFont = await pdfDoc.embedFont(input.micrFontBytes);
  }

  let signatureImage: PDFImage | null = null;
  if (input.signatureImageBytes) {
    signatureImage =
      input.signatureImageMime === "image/jpeg"
        ? await pdfDoc.embedJpg(input.signatureImageBytes)
        : await pdfDoc.embedPng(input.signatureImageBytes);
  }

  let logoImage: PDFImage | null = null;
  if (input.logoImageBytes) {
    logoImage =
      input.logoImageMime === "image/jpeg"
        ? await pdfDoc.embedJpg(input.logoImageBytes)
        : await pdfDoc.embedPng(input.logoImageBytes);
  }

  for (const item of input.items) {
    const page = pdfDoc.addPage([PAGE_WIDTH_PT, PAGE_HEIGHT_PT]);
    const checkSlot = layout.checkSlots[0];

    drawPayrollCheckFace(page, {
      item,
      layoutKey: input.layoutKey,
      slotBottomY: checkSlot.yBottom,
      slotHeight: checkSlot.height,
      printMode: input.printMode,
      ox,
      oy,
      payer: input.payer,
      bank: input.bank,
      fontRegular,
      fontBold,
      micrFont,
      signatureImage,
      logoImage,
    });

    for (const stub of layout.stubSlots) {
      drawPayrollStub(page, {
        stubLabel: stub.label,
        stubBottomY: stub.yBottom,
        stubHeight: stub.height,
        ox,
        oy,
        payer: input.payer,
        item,
        fontRegular,
        fontBold,
      });
      if (item.isVoided) {
        drawVoidWatermark(page, stub.yBottom, stub.height, fontBold, ox, oy);
      }
    }
  }

  return pdfDoc.save();
}
