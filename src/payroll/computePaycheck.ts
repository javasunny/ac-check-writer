import type { CalcMode, PayFrequency, PayType } from "../db/types";

export const PAY_PERIODS_PER_YEAR: Record<PayFrequency, number> = {
  weekly: 52,
  biweekly: 26,
  semimonthly: 24,
  monthly: 12,
};

export interface PaycheckEarningInput {
  earningTypeId: number | null;
  label: string;
  /** Stored as integer hundredths of an hour (e.g. 40 hrs = 4000, 1.5 hrs = 150) */
  hoursHundredths: number;
  rateCents: number;
  /** If provided, overrides hours * rate calculation (e.g. Bonus, Commission, Salary) */
  fixedAmountCents?: number;
}

export interface PaycheckDeductionInput {
  deductionTypeId: number | null;
  label: string;
  calcMode: CalcMode;
  /** Used when calcMode === "fixed" */
  fixedAmountCents: number;
  /** Basis points when calcMode === "percent" (e.g. 6.2% = 620, 1.45% = 145) */
  rateBp: number;
}

export interface ComputePaycheckInput {
  payType: PayType;
  payFrequency: PayFrequency;
  hourlyRateCents: number;
  annualSalaryCents: number;
  overtimeMultiplierBp: number; // e.g. 15000 = 1.5x
  regularHoursHundredths: number;
  overtimeHoursHundredths: number;
  regularEarningTypeId: number | null;
  overtimeEarningTypeId: number | null;
  extraEarnings: PaycheckEarningInput[];
  deductions: PaycheckDeductionInput[];
}

export interface ComputedEarningLine {
  earningTypeId: number | null;
  label: string;
  hoursHundredths: number;
  rateCents: number;
  amountCents: number;
}

export interface ComputedDeductionLine {
  deductionTypeId: number | null;
  label: string;
  calcMode: CalcMode;
  rateBp: number;
  amountCents: number;
}

export interface ComputedPaycheck {
  earnings: ComputedEarningLine[];
  deductions: ComputedDeductionLine[];
  grossCents: number;
  totalDeductionsCents: number;
  netCents: number;
}

export function roundHoursTimesRate(
  hoursHundredths: number,
  rateCents: number
): number {
  if (hoursHundredths < 0 || rateCents < 0) {
    throw new RangeError("Hours and rate cannot be negative.");
  }
  return Math.round((hoursHundredths * rateCents) / 100);
}

export function computeOvertimeRateCents(
  hourlyRateCents: number,
  overtimeMultiplierBp: number
): number {
  return Math.round((hourlyRateCents * overtimeMultiplierBp) / 10000);
}

export function computeSalaryPeriodCents(
  annualSalaryCents: number,
  payFrequency: PayFrequency
): number {
  const periods = PAY_PERIODS_PER_YEAR[payFrequency];
  return Math.round(annualSalaryCents / periods);
}

export function computePercentDeductionCents(
  grossCents: number,
  rateBp: number
): number {
  return Math.round((grossCents * rateBp) / 10000);
}

export function computePaycheck(input: ComputePaycheckInput): ComputedPaycheck {
  const earnings: ComputedEarningLine[] = [];

  if (input.payType === "hourly") {
    if (input.regularHoursHundredths > 0) {
      earnings.push({
        earningTypeId: input.regularEarningTypeId,
        label: "Regular",
        hoursHundredths: input.regularHoursHundredths,
        rateCents: input.hourlyRateCents,
        amountCents: roundHoursTimesRate(
          input.regularHoursHundredths,
          input.hourlyRateCents
        ),
      });
    }
    if (input.overtimeHoursHundredths > 0) {
      const otRateCents = computeOvertimeRateCents(
        input.hourlyRateCents,
        input.overtimeMultiplierBp
      );
      earnings.push({
        earningTypeId: input.overtimeEarningTypeId,
        label: "Overtime",
        hoursHundredths: input.overtimeHoursHundredths,
        rateCents: otRateCents,
        amountCents: roundHoursTimesRate(
          input.overtimeHoursHundredths,
          otRateCents
        ),
      });
    }
  } else {
    const baseSalaryCents = computeSalaryPeriodCents(
      input.annualSalaryCents,
      input.payFrequency
    );
    earnings.push({
      earningTypeId: input.regularEarningTypeId,
      label: "Regular",
      hoursHundredths: 0,
      rateCents: baseSalaryCents,
      amountCents: baseSalaryCents,
    });
  }

  for (const extra of input.extraEarnings) {
    const amountCents =
      extra.fixedAmountCents !== undefined
        ? Math.round(extra.fixedAmountCents)
        : roundHoursTimesRate(extra.hoursHundredths, extra.rateCents);
    if (amountCents < 0) {
      throw new RangeError(`Earning "${extra.label}" cannot be negative.`);
    }
    if (amountCents === 0 && extra.hoursHundredths === 0) {
      continue;
    }
    earnings.push({
      earningTypeId: extra.earningTypeId,
      label: extra.label.trim() || "Additional Earning",
      hoursHundredths: extra.hoursHundredths,
      rateCents: extra.fixedAmountCents !== undefined ? amountCents : extra.rateCents,
      amountCents,
    });
  }

  const grossCents = earnings.reduce((sum, e) => sum + e.amountCents, 0);

  const deductions: ComputedDeductionLine[] = [];
  for (const ded of input.deductions) {
    const amountCents =
      ded.calcMode === "percent"
        ? computePercentDeductionCents(grossCents, ded.rateBp)
        : Math.round(ded.fixedAmountCents);

    if (amountCents < 0) {
      throw new RangeError(`Deduction "${ded.label}" cannot be negative.`);
    }
    if (amountCents === 0) {
      continue;
    }
    deductions.push({
      deductionTypeId: ded.deductionTypeId,
      label: ded.label.trim() || "Deduction",
      calcMode: ded.calcMode,
      rateBp: ded.calcMode === "percent" ? ded.rateBp : 0,
      amountCents,
    });
  }

  const totalDeductionsCents = deductions.reduce((sum, d) => sum + d.amountCents, 0);
  const netCents = grossCents - totalDeductionsCents;

  if (netCents < 0) {
    throw new RangeError(
      `Net pay cannot be negative (gross ${grossCents} cents, deductions ${totalDeductionsCents} cents).`
    );
  }

  return {
    earnings,
    deductions,
    grossCents,
    totalDeductionsCents,
    netCents,
  };
}

export interface SsWageBaseWarningInput {
  ytdGrossBeforeCents: number;
  currentGrossCents: number;
  ssWageBaseCents: number;
}

export function checkSsWageBaseWarning(
  input: SsWageBaseWarningInput
): string | null {
  const { ytdGrossBeforeCents, currentGrossCents, ssWageBaseCents } = input;
  if (ssWageBaseCents <= 0) return null;

  const projected = ytdGrossBeforeCents + currentGrossCents;
  const formattedBase = `$${(ssWageBaseCents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

  if (ytdGrossBeforeCents >= ssWageBaseCents) {
    return `YTD gross already exceeds the Social Security wage base (${formattedBase}). Please verify Social Security withholding manually.`;
  }
  if (projected > ssWageBaseCents) {
    return `This paycheck pushes YTD gross over the Social Security wage base (${formattedBase}). Please verify Social Security withholding manually.`;
  }
  if (projected >= Math.round(ssWageBaseCents * 0.9)) {
    return `YTD gross is approaching the Social Security wage base (${formattedBase}).`;
  }
  return null;
}

export function parseHoursToHundredths(input: string): number {
  const cleaned = input.trim();
  if (!cleaned) return 0;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return 0;
  const whole = Number.parseInt(match[1], 10);
  const frac = Number.parseInt((match[2] ?? "").padEnd(2, "0") || "0", 10);
  return whole * 100 + frac;
}

export function formatHoursHundredths(hundredths: number): string {
  const whole = Math.floor(hundredths / 100);
  const frac = String(hundredths % 100).padStart(2, "0");
  return `${whole}.${frac}`;
}

function formatLocalIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Computes default Payroll Run Wizard dates relative to referenceDate's local week (Sun–Sat):
 * - periodStart: last week's Sunday (current week Sunday - 7 days)
 * - periodEnd:   last week's Saturday (current week Sunday - 1 day)
 * - payDate:     current week's Friday (current week Sunday + 5 days)
 */
export function getDefaultPayrollDates(referenceDate: Date = new Date()): {
  periodStart: string;
  periodEnd: string;
  payDate: string;
} {
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();
  const day = referenceDate.getDate();
  const sundayOffset = -referenceDate.getDay();

  return {
    periodStart: formatLocalIso(new Date(year, month, day + sundayOffset - 7)),
    periodEnd: formatLocalIso(new Date(year, month, day + sundayOffset - 1)),
    payDate: formatLocalIso(new Date(year, month, day + sundayOffset + 5)),
  };
}
