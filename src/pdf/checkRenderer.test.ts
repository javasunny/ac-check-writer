import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  fillAmountWordsWithStars,
  formatPayeeAddressLines,
  renderChecksPdf,
} from "./checkRenderer";
import { formatMicrLine, formatMicrPreview } from "./micr";

const micrFontBytes = new Uint8Array(
  readFileSync(resolve(process.cwd(), "public/fonts/GnuMICR.ttf"))
);

const samplePayer = {
  type: "company" as const,
  name: "ACME Logistics LLC",
  addressLine1: "123 Example St",
  cityStateZip: "Springfield, IL 62701",
  phone: "(217) 555-0100",
};

const sampleBank = {
  bankName: "First National Bank",
  bankAddress: "100 Main St, Chicago, IL 60601",
  routingNumber: "021000021",
  accountNumber: "1234567890",
};

describe("MICR formatting", () => {
  it("formats company and personal MICR lines using GnuMICR codes", () => {
    expect(
      formatMicrLine({
        profileType: "company",
        routingNumber: "021000021",
        accountNumber: "1234567890",
        checkNumber: "3864",
      })
    ).toBe("C000003864C A021000021A 1234567890C");

    expect(
      formatMicrLine({
        profileType: "personal",
        routingNumber: "021000021",
        accountNumber: "987654321",
        checkNumber: "1001",
      })
    ).toBe("A021000021A 987654321C 000001001");

    expect(
      formatMicrPreview({
        profileType: "company",
        routingNumber: "021000021",
        accountNumber: "1234567890",
        checkNumber: "3864",
      })
    ).toBe("⑈000003864⑈ ⑆021000021⑆ 1234567890⑈");
  });
});

describe("renderChecksPdf", () => {
  it("embeds real GnuMICR.ttf and renders a blank company check PDF", async () => {
    const bytes = await renderChecksPdf({
      layoutKey: "check-top",
      printMode: "blank",
      payer: samplePayer,
      bank: sampleBank,
      micrFontBytes,
      checks: [
        {
          checkNumber: "3864",
          checkDate: "2026-12-30",
          payeeName: "Acme Property Management LLC",
          amountCents: 123456,
          memo: "January Rent",
        },
      ],
    });

    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
  });

  it("renders pre-printed check mode cleanly", async () => {
    const bytes = await renderChecksPdf({
      layoutKey: "check-middle",
      printMode: "preprinted",
      offsetXPt: 3.5,
      offsetYPt: -2,
      payer: samplePayer,
      bank: sampleBank,
      checks: [
        {
          checkNumber: "3865",
          checkDate: "2026-12-30",
          payeeName: "City Electric Co",
          amountCents: 8473,
          memo: "Account Number 0000012345",
        },
      ],
    });

    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
  });

  it("paginates 3 personal checks per page", async () => {
    const personalPayer = { ...samplePayer, type: "personal" as const, name: "Jane Doe" };
    const checks = [1, 2, 3, 4].map((n) => ({
      checkNumber: String(1000 + n),
      checkDate: "2026-12-30",
      payeeName: `Payee ${n}`,
      amountCents: n * 2500,
      memo: `Test ${n}`,
    }));

    const bytes = await renderChecksPdf({
      layoutKey: "three-per-page",
      printMode: "blank",
      payer: personalPayer,
      bank: sampleBank,
      micrFontBytes,
      checks,
    });

    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(2);
  });

  it("renders multiple 1-per-page company checks into a multi-page PDF", async () => {
    const checks = [1, 2, 3].map((n) => ({
      checkNumber: String(4000 + n),
      checkDate: "2026-12-30",
      payeeName: `Vendor ${n}`,
      amountCents: n * 10000,
      memo: `Invoice ${n}`,
    }));

    const bytes = await renderChecksPdf({
      layoutKey: "check-top",
      printMode: "blank",
      payer: samplePayer,
      bank: sampleBank,
      micrFontBytes,
      checks,
    });

    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(3);
  });

  it("formats and renders payee mailing address lines for window envelopes", async () => {
    const lines = formatPayeeAddressLines({
      address_line1: "450 Lexington Ave",
      address_line2: "Suite 1200",
      city: "New York",
      state: "NY",
      zip: "10017",
    });
    expect(lines).toEqual([
      "450 Lexington Ave",
      "Suite 1200",
      "New York, NY 10017",
    ]);

    const bytes = await renderChecksPdf({
      layoutKey: "check-top",
      printMode: "blank",
      payer: samplePayer,
      bank: sampleBank,
      micrFontBytes,
      checks: [
        {
          checkNumber: "4010",
          checkDate: "2026-12-30",
          payeeName: "Acme Landlord LLC",
          payeeAddressLines: lines,
          amountCents: 250000,
          memo: "January Rent",
        },
      ],
    });

    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
  });

  it("fills written amount with trailing asterisks up to line width and renders pro check fields + VOID watermark", async () => {
    const tmpDoc = await PDFDocument.create();
    const helv = await tmpDoc.embedFont(StandardFonts.Helvetica);
    const filled = fillAmountWordsWithStars("One Hundred and 00/100", helv, 9.5, 492);
    expect(filled.startsWith("One Hundred and 00/100 ***")).toBe(true);
    expect(filled.endsWith("*")).toBe(true);
    expect(helv.widthOfTextAtSize(filled, 9.5)).toBeLessThanOrEqual(492);

    const logoBytes = new Uint8Array(
      readFileSync(resolve(process.cwd(), "src-tauri/icons/32x32.png"))
    );

    const bytes = await renderChecksPdf({
      layoutKey: "check-top",
      printMode: "blank",
      payer: { ...samplePayer, voidAfterDays: 90 },
      bank: { ...sampleBank, fractionalNumber: "2-1/710" },
      micrFontBytes,
      logoImageBytes: logoBytes,
      logoImageMime: "image/png",
      checks: [
        {
          checkNumber: "4099",
          checkDate: "2026-12-30",
          payeeName: "Voided Vendor LLC",
          amountCents: 10000,
          memo: "Cancelled",
          isVoided: true,
        },
      ],
    });

    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
  });
});
