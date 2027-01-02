import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { LayoutKey, PayerProfileType, PrintMode } from "../db/types";
import { amountToWords, formatCurrency } from "../utils/amountToWords";
import { formatUsPhone } from "../utils/formatters";
import { CHECK_LAYOUTS, PAGE_HEIGHT_PT, PAGE_WIDTH_PT, type TextSlot } from "./layouts";
import { formatMicrLine } from "./micr";

export interface CheckRenderItem {
  checkNumber: string;
  checkDate: string; // YYYY-MM-DD or display string
  payeeName: string;
  payeeAddressLines?: string[];
  amountCents: number;
  memo?: string;
  isVoided?: boolean;
}

export function formatPayeeAddressLines(payee: {
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  zip: string;
}): string[] {
  const lines: string[] = [];
  if (payee.address_line1.trim()) {
    lines.push(payee.address_line1.trim());
  }
  if (payee.address_line2.trim()) {
    lines.push(payee.address_line2.trim());
  }
  const cityStateZip = [
    payee.city.trim(),
    [payee.state.trim(), payee.zip.trim()].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ");
  if (cityStateZip) {
    lines.push(cityStateZip);
  }
  return lines.slice(0, 3);
}

export interface CheckRenderPayer {
  type: PayerProfileType;
  name: string;
  ein?: string;
  addressLine1: string;
  addressLine2?: string;
  cityStateZip: string;
  phone?: string;
  voidAfterDays?: number;
}

export interface CheckRenderBank {
  bankName: string;
  bankAddress?: string;
  routingNumber: string;
  fractionalNumber?: string;
  accountNumber: string;
}

export interface RenderChecksPdfInput {
  layoutKey: LayoutKey;
  printMode: PrintMode;
  offsetXPt?: number;
  offsetYPt?: number;
  payer: CheckRenderPayer;
  bank: CheckRenderBank;
  checks: CheckRenderItem[];
  micrFontBytes?: Uint8Array;
  signatureImageBytes?: Uint8Array;
  signatureImageMime?: "image/png" | "image/jpeg";
  logoImageBytes?: Uint8Array;
  logoImageMime?: "image/png" | "image/jpeg";
}

const DARK = rgb(0.08, 0.09, 0.12);
const MUTED = rgb(0.35, 0.38, 0.43);
const RULE = rgb(0.55, 0.58, 0.63);
const BLACK = rgb(0, 0, 0);
const VOID_RED = rgb(0.78, 0.12, 0.12);

/**
 * Pads the written check amount with trailing asterisks to fill the amount line
 * and prevent post-issue alteration (minimum 3 asterisks).
 */
export function fillAmountWordsWithStars(
  words: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string {
  const base = `${words.trim()} `;
  let result = `${base}***`;
  const targetWidth = maxWidth - 4;
  while (font.widthOfTextAtSize(`${result}*`, fontSize) <= targetWidth) {
    result += "*";
  }
  return result;
}

/**
 * Draws a large semi-transparent diagonal "VOID" watermark across a check or stub slot.
 */
export function drawVoidWatermark(
  page: PDFPage,
  slotBottomY: number,
  slotHeight: number,
  fontBold: PDFFont,
  ox = 0,
  oy = 0
): void {
  const text = "VOID";
  const fontSize = Math.min(68, Math.max(42, slotHeight * 0.27));
  const textWidth = fontBold.widthOfTextAtSize(text, fontSize);
  const angleRad = (24 * Math.PI) / 180;
  const centerX = PAGE_WIDTH_PT * 0.5 + ox;
  const centerY = slotBottomY + slotHeight * 0.52 + oy;
  const x = centerX - (textWidth * Math.cos(angleRad)) / 2;
  const y = centerY - (textWidth * Math.sin(angleRad)) / 2 - fontSize * 0.28;
  page.drawText(text, {
    x,
    y,
    size: fontSize,
    font: fontBold,
    color: VOID_RED,
    opacity: 0.24,
    rotate: degrees(24),
  });
}

let cachedMicrFontBytes: Promise<Uint8Array> | null = null;

export async function loadMicrFontBytes(): Promise<Uint8Array> {
  if (!cachedMicrFontBytes) {
    cachedMicrFontBytes = fetch("/fonts/GnuMICR.ttf").then(async (res) => {
      if (!res.ok) {
        throw new Error(`Failed to load MICR font (${res.status})`);
      }
      return new Uint8Array(await res.arrayBuffer());
    });
  }
  return cachedMicrFontBytes;
}

export function formatDisplayDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return isoDate;
  return `${m[2]}/${m[3]}/${m[1]}`;
}

function fitText(text: string, font: PDFFont, fontSize: number, maxWidth?: number): string {
  if (!maxWidth || !text) return text;
  if (font.widthOfTextAtSize(text, fontSize) <= maxWidth) return text;
  let truncated = text;
  while (truncated.length > 0 && font.widthOfTextAtSize(`${truncated}...`, fontSize) > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return `${truncated}...`;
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
  const textWidth = font.widthOfTextAtSize(fitted, slot.fontSize);
  const x = slot.align === "right" ? slot.x - textWidth + ox : slot.x + ox;
  const y = slotBottomY + slot.yOffset + oy;
  page.drawText(fitted, { x, y, size: slot.fontSize, font, color });
}

function drawSingleCheck(
  page: PDFPage,
  params: {
    check: CheckRenderItem;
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
    check,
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
  const isBlank = printMode === "blank";

  if (isBlank) {
    // Optional company logo (left of payer block)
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

    // Payer header
    drawSlotText(page, payer.name, shiftSlot(f.payerName), slotBottomY, fontBold, BLACK, ox, oy);
    if (payer.addressLine1) {
      drawSlotText(
        page,
        payer.addressLine1,
        shiftSlot(f.payerAddress),
        slotBottomY,
        fontRegular,
        DARK,
        ox,
        oy
      );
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

    // Bank header
    drawSlotText(page, bank.bankName, f.bankName, slotBottomY, fontBold, DARK, ox, oy);
    if (bank.bankAddress) {
      drawSlotText(page, bank.bankAddress, f.bankAddress, slotBottomY, fontRegular, MUTED, ox, oy);
    }

    // Check number & optional fractional routing number
    const rawNo = check.checkNumber.trim();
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

    // Optional VOID AFTER N DAYS notice
    if (payer.voidAfterDays && payer.voidAfterDays > 0) {
      drawSlotText(
        page,
        `VOID AFTER ${payer.voidAfterDays} DAYS`,
        {
          x: 576,
          yOffset: layoutKey === "three-per-page" ? 84 : 103,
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

    // Static labels & guide lines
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

    // MICR line
    if (micrFont) {
      const micr = formatMicrLine({
        profileType: payer.type,
        routingNumber: bank.routingNumber,
        accountNumber: bank.accountNumber,
        checkNumber: check.checkNumber,
      });
      drawSlotText(page, micr, f.micrLine, slotBottomY, micrFont, BLACK, ox, oy);
    }
  }

  // Variable check fields (printed on both blank & pre-printed check stock)
  drawSlotText(
    page,
    formatDisplayDate(check.checkDate),
    f.date,
    slotBottomY,
    fontRegular,
    BLACK,
    ox,
    oy
  );
  drawSlotText(page, check.payeeName, f.payeeName, slotBottomY, fontBold, BLACK, ox, oy);
  drawSlotText(
    page,
    `***${formatCurrency(check.amountCents).replace(/^\$/, "")}`,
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
      amountToWords(check.amountCents),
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
  if (check.memo) {
    drawSlotText(page, check.memo, f.memo, slotBottomY, fontRegular, BLACK, ox, oy);
  }

  // Optional payee mailing address (window-envelope zone below written amount line)
  if (check.payeeAddressLines && check.payeeAddressLines.length > 0) {
    const isThreePerPage = layoutKey === "three-per-page";
    const startY = slotBottomY + (isThreePerPage ? 83 : 102) + oy;
    const stepY = isThreePerPage ? 8 : 9;
    const fontSize = isThreePerPage ? 7 : 7.8;
    const addrX = f.payeeName.x + ox;
    check.payeeAddressLines.slice(0, 3).forEach((line, idx) => {
      const fitted = fitText(line, fontRegular, fontSize, 260);
      page.drawText(fitted, {
        x: addrX,
        y: startY - idx * stepY,
        size: fontSize,
        font: fontRegular,
        color: DARK,
      });
    });
  }

  // Optional signature image
  if (signatureImage) {
    const dims = signatureImage.scaleToFit(f.signatureImage.width, f.signatureImage.height);
    const sigX = f.signatureImage.x + ox + (f.signatureImage.width - dims.width) / 2;
    const sigY = slotBottomY + f.signatureImage.yOffset + oy;
    page.drawImage(signatureImage, {
      x: sigX,
      y: sigY,
      width: dims.width,
      height: dims.height,
    });
  }

  // Diagonal VOID watermark for voided checks
  if (check.isVoided) {
    drawVoidWatermark(page, slotBottomY, slotHeight, fontBold, ox, oy);
  }
}

function drawRegularStub(
  page: PDFPage,
  params: {
    stubLabel: string;
    stubBottomY: number;
    stubHeight: number;
    ox: number;
    oy: number;
    payer: CheckRenderPayer;
    check: CheckRenderItem;
    fontRegular: PDFFont;
    fontBold: PDFFont;
  }
): void {
  const { stubLabel, stubBottomY, stubHeight, ox, oy, payer, check, fontRegular, fontBold } =
    params;
  const topY = stubBottomY + stubHeight + oy;
  const leftX = 36 + ox;
  const rightX = 576 + ox;

  // Header divider line
  page.drawLine({
    start: { x: leftX, y: topY - 12 },
    end: { x: rightX, y: topY - 12 },
    thickness: 0.6,
    color: RULE,
  });

  page.drawText(`${payer.name} — ${stubLabel}`, {
    x: leftX,
    y: topY - 28,
    size: 10,
    font: fontBold,
    color: DARK,
  });

  page.drawText(`Check #: ${check.checkNumber}`, {
    x: rightX - fontBold.widthOfTextAtSize(`Check #: ${check.checkNumber}`, 10),
    y: topY - 28,
    size: 10,
    font: fontBold,
    color: DARK,
  });

  const rows: [string, string][] = [
    ["Check Date", formatDisplayDate(check.checkDate)],
    ["Pay To", check.payeeName],
    ["Amount", formatCurrency(check.amountCents)],
    ["Memo", check.memo || "—"],
  ];

  let y = topY - 56;
  for (const [label, value] of rows) {
    page.drawText(label, { x: leftX, y, size: 8.5, font: fontBold, color: MUTED });
    page.drawText(fitText(value, fontRegular, 9.5, 420), {
      x: leftX + 95,
      y,
      size: 9.5,
      font: fontRegular,
      color: DARK,
    });
    page.drawLine({
      start: { x: leftX, y: y - 6 },
      end: { x: rightX, y: y - 6 },
      thickness: 0.4,
      color: rgb(0.84, 0.86, 0.89),
    });
    y -= 24;
  }

  if (check.isVoided) {
    drawVoidWatermark(page, stubBottomY, stubHeight, fontBold, ox, oy);
  }
}

export async function renderChecksPdf(input: RenderChecksPdfInput): Promise<Uint8Array> {
  if (input.checks.length === 0) {
    throw new Error("At least one check is required to render PDF.");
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

  const perPage = layout.checksPerPage;
  for (let i = 0; i < input.checks.length; i += perPage) {
    const page = pdfDoc.addPage([PAGE_WIDTH_PT, PAGE_HEIGHT_PT]);
    const slice = input.checks.slice(i, i + perPage);

    slice.forEach((check, idx) => {
      const slot = layout.checkSlots[idx];
      drawSingleCheck(page, {
        check,
        layoutKey: input.layoutKey,
        slotBottomY: slot.yBottom,
        slotHeight: slot.height,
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

      if (perPage === 1 && layout.stubSlots.length > 0) {
        for (const stub of layout.stubSlots) {
          const regularStubLabel =
            stub.label === "Employee Copy" ? "Payee Copy" : stub.label;
          drawRegularStub(page, {
            stubLabel: regularStubLabel,
            stubBottomY: stub.yBottom,
            stubHeight: stub.height,
            ox,
            oy,
            payer: input.payer,
            check,
            fontRegular,
            fontBold,
          });
        }
      }
    });
  }

  return pdfDoc.save();
}
