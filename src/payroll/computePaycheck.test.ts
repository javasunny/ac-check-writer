import { describe, expect, it } from "vitest";
import {
  checkSsWageBaseWarning,
  computePaycheck,
  computeSalaryPeriodCents,
  formatHoursHundredths,
  getDefaultPayrollDates,
  parseHoursToHundredths,
} from "./computePaycheck";

describe("computePaycheck", () => {
  it("computes hourly pay with 1.5x overtime and mixed fixed/percent deductions", () => {
    const result = computePaycheck({
      payType: "hourly",
      payFrequency: "biweekly",
      hourlyRateCents: 2000, // $20.00/hr
      annualSalaryCents: 0,
      overtimeMultiplierBp: 15000, // 1.5x -> $30.00/hr
      regularHoursHundredths: 8000, // 80.00 hrs -> $1,600.00
      overtimeHoursHundredths: 500, // 5.00 hrs -> $150.00
      regularEarningTypeId: 1,
      overtimeEarningTypeId: 2,
      extraEarnings: [
        {
          earningTypeId: null,
          label: "Bonus",
          hoursHundredths: 0,
          rateCents: 0,
          fixedAmountCents: 10000, // $100.00
        },
      ],
      deductions: [
        {
          deductionTypeId: 1,
          label: "Federal Income Tax",
          calcMode: "fixed",
          fixedAmountCents: 15000,
          rateBp: 0,
        },
        {
          deductionTypeId: 2,
          label: "Social Security",
          calcMode: "percent",
          fixedAmountCents: 0,
          rateBp: 620, // 6.2% of $1,850.00 = $114.70
        },
        {
          deductionTypeId: 3,
          label: "Medicare",
          calcMode: "percent",
          fixedAmountCents: 0,
          rateBp: 145, // 1.45% of $1,850.00 = $26.83 (2682.5 rounded)
        },
      ],
    });

    expect(result.grossCents).toBe(185000);
    expect(result.earnings.find((e) => e.label === "Overtime")?.rateCents).toBe(3000);
    expect(result.earnings.find((e) => e.label === "Overtime")?.amountCents).toBe(15000);
    expect(result.deductions.find((d) => d.label === "Social Security")?.amountCents).toBe(11470);
    expect(result.deductions.find((d) => d.label === "Medicare")?.amountCents).toBe(2683);
    expect(result.totalDeductionsCents).toBe(15000 + 11470 + 2683);
    expect(result.netCents).toBe(185000 - (15000 + 11470 + 2683));
  });

  it("computes salary per period across all 4 pay frequencies", () => {
    const annual = 5_200_000; // $52,000.00
    expect(computeSalaryPeriodCents(annual, "weekly")).toBe(100000);
    expect(computeSalaryPeriodCents(annual, "biweekly")).toBe(200000);
    expect(computeSalaryPeriodCents(annual, "semimonthly")).toBe(216667);
    expect(computeSalaryPeriodCents(annual, "monthly")).toBe(433333);

    const res = computePaycheck({
      payType: "salary",
      payFrequency: "biweekly",
      hourlyRateCents: 0,
      annualSalaryCents: annual,
      overtimeMultiplierBp: 15000,
      regularHoursHundredths: 0,
      overtimeHoursHundredths: 0,
      regularEarningTypeId: 1,
      overtimeEarningTypeId: 2,
      extraEarnings: [],
      deductions: [],
    });
    expect(res.grossCents).toBe(200000);
    expect(res.netCents).toBe(200000);
  });

  it("rejects negative net pay", () => {
    expect(() =>
      computePaycheck({
        payType: "hourly",
        payFrequency: "weekly",
        hourlyRateCents: 2000,
        annualSalaryCents: 0,
        overtimeMultiplierBp: 15000,
        regularHoursHundredths: 1000, // $200.00
        overtimeHoursHundredths: 0,
        regularEarningTypeId: 1,
        overtimeEarningTypeId: 2,
        extraEarnings: [],
        deductions: [
          {
            deductionTypeId: 1,
            label: "Health Insurance",
            calcMode: "fixed",
            fixedAmountCents: 25000, // $250.00
            rateBp: 0,
          },
        ],
      })
    ).toThrow(RangeError);
  });

  it("parses and formats hours in hundredths cleanly", () => {
    expect(parseHoursToHundredths("40")).toBe(4000);
    expect(parseHoursToHundredths("37.5")).toBe(3750);
    expect(parseHoursToHundredths("12.25")).toBe(1225);
    expect(formatHoursHundredths(3750)).toBe("37.50");
  });

  it("warns when approaching or exceeding SS wage base", () => {
    const base = 18_450_000;
    expect(
      checkSsWageBaseWarning({
        ytdGrossBeforeCents: 5_000_000,
        currentGrossCents: 300_000,
        ssWageBaseCents: base,
      })
    ).toBeNull();
    expect(
      checkSsWageBaseWarning({
        ytdGrossBeforeCents: 16_500_000,
        currentGrossCents: 300_000,
        ssWageBaseCents: base,
      })
    ).toContain("approaching");
    expect(
      checkSsWageBaseWarning({
        ytdGrossBeforeCents: 18_300_000,
        currentGrossCents: 300_000,
        ssWageBaseCents: base,
      })
    ).toContain("pushes YTD gross over");
    expect(
      checkSsWageBaseWarning({
        ytdGrossBeforeCents: 18_500_000,
        currentGrossCents: 200_000,
        ssWageBaseCents: base,
      })
    ).toContain("already exceeds");
  });

  it("computes default payroll dates for mid-week, Sunday, and Saturday", () => {
    // Wed Dec 30, 2026 -> Sun Dec 27..Sat Jan 2 week
    expect(getDefaultPayrollDates(new Date(2026, 11, 30))).toEqual({
      periodStart: "2026-12-20",
      periodEnd: "2026-12-26",
      payDate: "2027-01-01",
    });
    // Sun Dec 27, 2026 -> same week
    expect(getDefaultPayrollDates(new Date(2026, 11, 27))).toEqual({
      periodStart: "2026-12-20",
      periodEnd: "2026-12-26",
      payDate: "2027-01-01",
    });
    // Sat Jan 2, 2027 -> same week
    expect(getDefaultPayrollDates(new Date(2027, 0, 2))).toEqual({
      periodStart: "2026-12-20",
      periodEnd: "2026-12-26",
      payDate: "2027-01-01",
    });
  });
});
