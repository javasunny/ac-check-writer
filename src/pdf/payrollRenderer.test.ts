import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { computePaycheck } from "../payroll/computePaycheck";
import { renderPayrollChecksPdf } from "./payrollRenderer";

const micrFontBytes = new Uint8Array(
  readFileSync(resolve(process.cwd(), "public/fonts/GnuMICR.ttf"))
);

describe("renderPayrollChecksPdf", () => {
  it("renders multi-employee payroll checks with 2 stubs and embedded GnuMICR font", async () => {
    const computed = computePaycheck({
      payType: "hourly",
      payFrequency: "biweekly",
      hourlyRateCents: 2500,
      annualSalaryCents: 0,
      overtimeMultiplierBp: 15000,
      regularHoursHundredths: 8000,
      overtimeHoursHundredths: 400,
      regularEarningTypeId: 1,
      overtimeEarningTypeId: 2,
      extraEarnings: [],
      deductions: [
        {
          deductionTypeId: 1,
          label: "Federal Income Tax",
          calcMode: "fixed",
          fixedAmountCents: 20000,
          rateBp: 0,
        },
        {
          deductionTypeId: 2,
          label: "Social Security",
          calcMode: "percent",
          fixedAmountCents: 0,
          rateBp: 620,
        },
        {
          deductionTypeId: 3,
          label: "Medicare",
          calcMode: "percent",
          fixedAmountCents: 0,
          rateBp: 145,
        },
      ],
    });

    const bytes = await renderPayrollChecksPdf({
      layoutKey: "check-top",
      printMode: "blank",
      payer: {
        type: "company",
        name: "ACME Logistics LLC",
        addressLine1: "123 Example St",
        cityStateZip: "Springfield, IL 62701",
      },
      bank: {
        bankName: "First National Bank",
        routingNumber: "021000021",
        accountNumber: "1234567890",
      },
      micrFontBytes,
      items: [1, 2].map((i) => ({
        checkNumber: String(3863 + i),
        checkDate: "2026-12-30",
        periodStart: "2026-12-13",
        periodEnd: "2026-12-26",
        employeeName: `Employee ${i}`,
        employeeSsn: `123-45-678${i}`,
        computed,
        ytd: {
          employeeId: i,
          taxYear: 2026,
          earningsByTypeId: { 1: 400000, 2: 30000 },
          earningsByLabel: { Regular: 400000, Overtime: 30000 },
          deductionsByTypeId: { 1: 40000, 2: 26660, 3: 6235 },
          deductionsByLabel: {
            "Federal Income Tax": 40000,
            "Social Security": 26660,
            Medicare: 6235,
          },
          grossCents: 430000,
          totalDeductionsCents: 72895,
          netCents: 357105,
        },
      })),
    });

    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
  });
});
