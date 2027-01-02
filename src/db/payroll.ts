import type {
  ComputedDeductionLine,
  ComputedEarningLine,
  ComputedPaycheck,
} from "../payroll/computePaycheck";
import type { PayrollCheckRenderItem } from "../pdf/payrollRenderer";
import { amountToWords } from "../utils/amountToWords";
import { advanceNextCheckNumber, type SqlDb } from "./profiles";
import { withTransaction } from "./transactions";
import type { BankAccount, CalcMode, CheckStatus, LayoutKey, PayRun, Paycheck, PaycheckTimecard, PayrollDraftRecord, PrintMode } from "./types";

export interface YtdItemSummary {
  typeId: number | null;
  label: string;
  amountCents: number;
}

export interface EmployeeYtdSummary {
  employeeId: number;
  taxYear: number;
  earningsByTypeId: Record<number, number>;
  earningsByLabel: Record<string, number>;
  deductionsByTypeId: Record<number, number>;
  deductionsByCode?: Record<string, number>;
  deductionsByLabel: Record<string, number>;
  grossCents: number;
  totalDeductionsCents: number;
  netCents: number;
}

/**
 * Computes live YTD totals for an employee directly from:
 *   ytd_opening_balances + SUM(non-voided paychecks/earnings/deductions)
 * Voiding a payroll check automatically rolls back YTD with zero drift.
 */
export async function getEmployeeYtdSummary(
  db: SqlDb,
  employeeId: number,
  taxYear: number
): Promise<EmployeeYtdSummary> {
  const earningsByTypeId: Record<number, number> = {};
  const earningsByLabel: Record<string, number> = {};
  const deductionsByTypeId: Record<number, number> = {};
  const deductionsByCode: Record<string, number> = {};
  const deductionsByLabel: Record<string, number> = {};

  const opening = await db.select<
    {
      item_kind: "earning" | "deduction";
      item_type_id: number;
      amount_cents: number;
      earning_name: string | null;
      deduction_name: string | null;
      deduction_code: string | null;
    }[]
  >(
    `SELECT y.item_kind, y.item_type_id, y.amount_cents,
            e.name AS earning_name, d.name AS deduction_name, d.code AS deduction_code
     FROM ytd_opening_balances y
     LEFT JOIN earning_types e ON y.item_kind = 'earning' AND e.id = y.item_type_id
     LEFT JOIN deduction_types d ON y.item_kind = 'deduction' AND d.id = y.item_type_id
     WHERE y.employee_id = $1 AND y.tax_year = $2`,
    [employeeId, taxYear]
  );

  let grossCents = 0;
  let totalDeductionsCents = 0;

  for (const row of opening) {
    if (row.item_kind === "earning") {
      earningsByTypeId[row.item_type_id] =
        (earningsByTypeId[row.item_type_id] ?? 0) + row.amount_cents;
      if (row.earning_name) {
        earningsByLabel[row.earning_name] =
          (earningsByLabel[row.earning_name] ?? 0) + row.amount_cents;
      }
      grossCents += row.amount_cents;
    } else {
      deductionsByTypeId[row.item_type_id] =
        (deductionsByTypeId[row.item_type_id] ?? 0) + row.amount_cents;
      if (row.deduction_code) {
        deductionsByCode[row.deduction_code] =
          (deductionsByCode[row.deduction_code] ?? 0) + row.amount_cents;
      }
      if (row.deduction_name) {
        deductionsByLabel[row.deduction_name] =
          (deductionsByLabel[row.deduction_name] ?? 0) + row.amount_cents;
      }
      totalDeductionsCents += row.amount_cents;
    }
  }

  const paycheckEarnings = await db.select<
    { earning_type_id: number | null; label: string; amount_cents: number }[]
  >(
    `SELECT pe.earning_type_id, pe.label, pe.amount_cents
     FROM paycheck_earnings pe
     JOIN paychecks p ON p.id = pe.paycheck_id
     WHERE p.employee_id = $1 AND p.tax_year = $2 AND p.is_voided = 0`,
    [employeeId, taxYear]
  );

  for (const row of paycheckEarnings) {
    if (row.earning_type_id !== null) {
      earningsByTypeId[row.earning_type_id] =
        (earningsByTypeId[row.earning_type_id] ?? 0) + row.amount_cents;
    }
    earningsByLabel[row.label] = (earningsByLabel[row.label] ?? 0) + row.amount_cents;
    grossCents += row.amount_cents;
  }

  const paycheckDeductions = await db.select<
    { deduction_type_id: number | null; deduction_code: string | null; label: string; amount_cents: number }[]
  >(
    `SELECT pd.deduction_type_id,
            COALESCE(NULLIF(pd.deduction_code, ''), dt.code) AS deduction_code,
            pd.label,
            pd.amount_cents
     FROM paycheck_deductions pd
     JOIN paychecks p ON p.id = pd.paycheck_id
     LEFT JOIN deduction_types dt ON dt.id = pd.deduction_type_id
     WHERE p.employee_id = $1 AND p.tax_year = $2 AND p.is_voided = 0`,
    [employeeId, taxYear]
  );

  for (const row of paycheckDeductions) {
    if (row.deduction_type_id !== null) {
      deductionsByTypeId[row.deduction_type_id] =
        (deductionsByTypeId[row.deduction_type_id] ?? 0) + row.amount_cents;
    }
    if (row.deduction_code) {
      deductionsByCode[row.deduction_code] =
        (deductionsByCode[row.deduction_code] ?? 0) + row.amount_cents;
    }
    deductionsByLabel[row.label] =
      (deductionsByLabel[row.label] ?? 0) + row.amount_cents;
    totalDeductionsCents += row.amount_cents;
  }

  return {
    employeeId,
    taxYear,
    earningsByTypeId,
    earningsByLabel,
    deductionsByTypeId,
    deductionsByCode,
    deductionsByLabel,
    grossCents,
    totalDeductionsCents,
    netCents: grossCents - totalDeductionsCents,
  };
}

/**
 * Computes YTD totals as of a specific historical paycheck (used when reprinting
 * past payroll checks from the Check Register so stubs reflect accurate historical YTD).
 */
export async function getEmployeeYtdSummaryAsOf(
  db: SqlDb,
  employeeId: number,
  taxYear: number,
  asOfPayDate: string,
  asOfPaycheckId: number
): Promise<EmployeeYtdSummary> {
  const earningsByTypeId: Record<number, number> = {};
  const earningsByLabel: Record<string, number> = {};
  const deductionsByTypeId: Record<number, number> = {};
  const deductionsByCode: Record<string, number> = {};
  const deductionsByLabel: Record<string, number> = {};

  const opening = await db.select<
    {
      item_kind: "earning" | "deduction";
      item_type_id: number;
      amount_cents: number;
      earning_name: string | null;
      deduction_name: string | null;
      deduction_code: string | null;
    }[]
  >(
    `SELECT y.item_kind, y.item_type_id, y.amount_cents,
            e.name AS earning_name, d.name AS deduction_name, d.code AS deduction_code
     FROM ytd_opening_balances y
     LEFT JOIN earning_types e ON y.item_kind = 'earning' AND e.id = y.item_type_id
     LEFT JOIN deduction_types d ON y.item_kind = 'deduction' AND d.id = y.item_type_id
     WHERE y.employee_id = $1 AND y.tax_year = $2`,
    [employeeId, taxYear]
  );

  let grossCents = 0;
  let totalDeductionsCents = 0;

  for (const row of opening) {
    if (row.item_kind === "earning") {
      earningsByTypeId[row.item_type_id] =
        (earningsByTypeId[row.item_type_id] ?? 0) + row.amount_cents;
      if (row.earning_name) {
        earningsByLabel[row.earning_name] =
          (earningsByLabel[row.earning_name] ?? 0) + row.amount_cents;
      }
      grossCents += row.amount_cents;
    } else {
      deductionsByTypeId[row.item_type_id] =
        (deductionsByTypeId[row.item_type_id] ?? 0) + row.amount_cents;
      if (row.deduction_code) {
        deductionsByCode[row.deduction_code] =
          (deductionsByCode[row.deduction_code] ?? 0) + row.amount_cents;
      }
      if (row.deduction_name) {
        deductionsByLabel[row.deduction_name] =
          (deductionsByLabel[row.deduction_name] ?? 0) + row.amount_cents;
      }
      totalDeductionsCents += row.amount_cents;
    }
  }

  const paycheckEarnings = await db.select<
    { earning_type_id: number | null; label: string; amount_cents: number }[]
  >(
    `SELECT pe.earning_type_id, pe.label, pe.amount_cents
     FROM paycheck_earnings pe
     JOIN paychecks p ON p.id = pe.paycheck_id
     WHERE p.employee_id = $1
       AND p.tax_year = $2
       AND (p.is_voided = 0 OR p.id = $4)
       AND (p.pay_date < $3 OR (p.pay_date = $3 AND p.id <= $4))`,
    [employeeId, taxYear, asOfPayDate, asOfPaycheckId]
  );

  for (const row of paycheckEarnings) {
    if (row.earning_type_id !== null) {
      earningsByTypeId[row.earning_type_id] =
        (earningsByTypeId[row.earning_type_id] ?? 0) + row.amount_cents;
    }
    earningsByLabel[row.label] = (earningsByLabel[row.label] ?? 0) + row.amount_cents;
    grossCents += row.amount_cents;
  }

  const paycheckDeductions = await db.select<
    { deduction_type_id: number | null; deduction_code: string | null; label: string; amount_cents: number }[]
  >(
    `SELECT pd.deduction_type_id,
            COALESCE(NULLIF(pd.deduction_code, ''), dt.code) AS deduction_code,
            pd.label,
            pd.amount_cents
     FROM paycheck_deductions pd
     JOIN paychecks p ON p.id = pd.paycheck_id
     LEFT JOIN deduction_types dt ON dt.id = pd.deduction_type_id
     WHERE p.employee_id = $1
       AND p.tax_year = $2
       AND (p.is_voided = 0 OR p.id = $4)
       AND (p.pay_date < $3 OR (p.pay_date = $3 AND p.id <= $4))`,
    [employeeId, taxYear, asOfPayDate, asOfPaycheckId]
  );

  for (const row of paycheckDeductions) {
    if (row.deduction_type_id !== null) {
      deductionsByTypeId[row.deduction_type_id] =
        (deductionsByTypeId[row.deduction_type_id] ?? 0) + row.amount_cents;
    }
    if (row.deduction_code) {
      deductionsByCode[row.deduction_code] =
        (deductionsByCode[row.deduction_code] ?? 0) + row.amount_cents;
    }
    deductionsByLabel[row.label] =
      (deductionsByLabel[row.label] ?? 0) + row.amount_cents;
    totalDeductionsCents += row.amount_cents;
  }

  return {
    employeeId,
    taxYear,
    earningsByTypeId,
    earningsByLabel,
    deductionsByTypeId,
    deductionsByCode,
    deductionsByLabel,
    grossCents,
    totalDeductionsCents,
    netCents: grossCents - totalDeductionsCents,
  };
}

export async function getPayrollCheckRenderData(
  db: SqlDb,
  paycheckId: number
): Promise<PayrollCheckRenderItem | null> {
  const rows = await db.select<
    {
      id: number;
      employee_id: number;
      tax_year: number;
      period_start: string;
      period_end: string;
      pay_date: string;
      gross_cents: number;
      total_deductions_cents: number;
      net_cents: number;
      first_name: string;
      last_name: string;
      ssn: string;
      check_number: string | null;
      memo: string | null;
    }[]
  >(
    `SELECT p.id, p.employee_id, p.tax_year, p.period_start, p.period_end, p.pay_date,
            p.gross_cents, p.total_deductions_cents, p.net_cents,
            e.first_name, e.last_name, e.ssn,
            c.check_number, c.memo
     FROM paychecks p
     JOIN employees e ON e.id = p.employee_id
     LEFT JOIN checks c ON c.id = p.check_id
     WHERE p.id = $1`,
    [paycheckId]
  );

  const pc = rows[0];
  if (!pc) return null;

  const [earningRows, deductionRows, ytd] = await Promise.all([
    db.select<
      {
        earning_type_id: number | null;
        label: string;
        hours_hundredths: number;
        rate_cents: number;
        amount_cents: number;
      }[]
    >(
      `SELECT earning_type_id, label, hours_hundredths, rate_cents, amount_cents
       FROM paycheck_earnings WHERE paycheck_id = $1 ORDER BY id ASC`,
      [paycheckId]
    ),
    db.select<
      {
        deduction_type_id: number | null;
        label: string;
        calc_mode: CalcMode;
        rate_bp: number;
        amount_cents: number;
      }[]
    >(
      `SELECT deduction_type_id, label, calc_mode, rate_bp, amount_cents
       FROM paycheck_deductions WHERE paycheck_id = $1 ORDER BY id ASC`,
      [paycheckId]
    ),
    getEmployeeYtdSummaryAsOf(db, pc.employee_id, pc.tax_year, pc.pay_date, pc.id),
  ]);

  const earnings: ComputedEarningLine[] = earningRows.map((e) => ({
    earningTypeId: e.earning_type_id,
    label: e.label,
    hoursHundredths: e.hours_hundredths,
    rateCents: e.rate_cents,
    amountCents: e.amount_cents,
  }));

  const deductions: ComputedDeductionLine[] = deductionRows.map((d) => ({
    deductionTypeId: d.deduction_type_id,
    label: d.label,
    calcMode: d.calc_mode,
    rateBp: d.rate_bp,
    amountCents: d.amount_cents,
  }));

  const computed: ComputedPaycheck = {
    earnings,
    deductions,
    grossCents: pc.gross_cents,
    totalDeductionsCents: pc.total_deductions_cents,
    netCents: pc.net_cents,
  };

  return {
    checkNumber: pc.check_number ?? "",
    checkDate: pc.pay_date,
    periodStart: pc.period_start,
    periodEnd: pc.period_end,
    employeeName: `${pc.first_name} ${pc.last_name}`.trim(),
    employeeSsn: pc.ssn,
    memo: pc.memo ?? "",
    computed,
    ytd,
  };
}

export async function getSsWageBaseForYear(
  db: SqlDb,
  taxYear: number
): Promise<number> {
  const rows = await db.select<{ value: string }[]>(
    `SELECT value FROM settings WHERE key = $1`,
    [`ss_wage_base_${taxYear}`]
  );
  if (rows[0]?.value) {
    const parsed = Number.parseInt(rows[0].value, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return taxYear <= 2025 ? 17_610_000 : 18_450_000;
}

export interface FinalizePayRunTimecardInput {
  work_date: string;
  time_in: string;
  time_out: string;
  deduct_lunch: 0 | 1;
  lunch_minutes: number;
  worked_minutes: number;
  notes: string;
}

export interface FinalizePayRunItem {
  employeeId: number;
  employeeName: string;
  checkNumber: string;
  memo: string;
  computed: ComputedPaycheck;
  timecards?: FinalizePayRunTimecardInput[];
  renderSnapshotJson?: string | null;
}

export interface FinalizePayRunInput {
  payerProfileId: number;
  bankAccountId: number;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  layoutKey: LayoutKey;
  printMode: PrintMode;
  renderSnapshotJson?: string | null;
  items: FinalizePayRunItem[];
}

export interface FinalizedPaycheckResult {
  paycheckId: number;
  checkId: number;
  employeeId: number;
  checkNumber: string;
  ytdAfter: EmployeeYtdSummary;
}

export interface FinalizePayRunResult {
  payRunId: number;
  paychecks: FinalizedPaycheckResult[];
}

export async function finalizePayRun(
  db: SqlDb,
  input: FinalizePayRunInput
): Promise<FinalizePayRunResult> {
  if (input.items.length === 0) {
    throw new Error("At least one employee paycheck is required.");
  }

  return withTransaction(db, async () => {
    const taxYear = Number.parseInt(input.payDate.slice(0, 4), 10) || new Date().getFullYear();
    const bankRows = await db.select<{ next_check_number: number }[]>(
      `SELECT next_check_number FROM bank_accounts WHERE id = $1`,
      [input.bankAccountId]
    );
    const originalNextCheckNumber = bankRows[0]?.next_check_number ?? null;

    const dedTypes = await db.select<{ id: number; code: string }[]>(
      `SELECT id, code FROM deduction_types WHERE payer_profile_id = $1`,
      [input.payerProfileId]
    );
    const dedCodeById = new Map<number, string>(dedTypes.map((t) => [t.id, t.code]));

    let payRunId: number | null = null;
    const createdCheckIds: number[] = [];

    try {
      const runRes = await db.execute(
        `INSERT INTO pay_runs (
          payer_profile_id, bank_account_id, period_start, period_end, pay_date, status
        ) VALUES ($1, $2, $3, $4, $5, 'finalized')`,
        [
          input.payerProfileId,
          input.bankAccountId,
          input.periodStart,
          input.periodEnd,
          input.payDate,
        ]
      );
      payRunId = Number(runRes.lastInsertId);

      const results: FinalizedPaycheckResult[] = [];

      for (const item of input.items) {
        const words = amountToWords(item.computed.netCents);
        const snapshotJson = item.renderSnapshotJson ?? input.renderSnapshotJson ?? null;
        const checkRes = await db.execute(
          `INSERT INTO checks (
            payer_profile_id, bank_account_id, check_number, check_date,
            payee_name, payee_id, amount_cents, amount_words, memo,
            check_type, paycheck_id, print_mode, layout_key, status, render_snapshot_json
          ) VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, 'payroll', NULL, $9, $10, 'printed', $11)`,
          [
            input.payerProfileId,
            input.bankAccountId,
            item.checkNumber.trim(),
            input.payDate,
            item.employeeName.trim(),
            item.computed.netCents,
            words,
            item.memo.trim(),
            input.printMode,
            input.layoutKey,
            snapshotJson,
          ]
        );
        const checkId = Number(checkRes.lastInsertId);
        createdCheckIds.push(checkId);

        const pcRes = await db.execute(
          `INSERT INTO paychecks (
            pay_run_id, employee_id, check_id, tax_year,
            period_start, period_end, pay_date,
            gross_cents, total_deductions_cents, net_cents, is_voided
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0)`,
          [
            payRunId,
            item.employeeId,
            checkId,
            taxYear,
            input.periodStart,
            input.periodEnd,
            input.payDate,
            item.computed.grossCents,
            item.computed.totalDeductionsCents,
            item.computed.netCents,
          ]
        );
        const paycheckId = Number(pcRes.lastInsertId);

        await db.execute(
          `UPDATE checks SET paycheck_id = $1 WHERE id = $2`,
          [paycheckId, checkId]
        );

        for (const e of item.computed.earnings) {
          await db.execute(
            `INSERT INTO paycheck_earnings
              (paycheck_id, earning_type_id, label, hours_hundredths, rate_cents, amount_cents)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              paycheckId,
              e.earningTypeId,
              e.label,
              e.hoursHundredths,
              e.rateCents,
              e.amountCents,
            ]
          );
        }

        for (const d of item.computed.deductions) {
          const code =
            d.deductionTypeId !== null ? dedCodeById.get(d.deductionTypeId) ?? "" : "";
          await db.execute(
            `INSERT INTO paycheck_deductions
              (paycheck_id, deduction_type_id, deduction_code, label, calc_mode, rate_bp, amount_cents)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              paycheckId,
              d.deductionTypeId,
              code,
              d.label,
              d.calcMode,
              d.rateBp,
              d.amountCents,
            ]
          );
        }

        if (item.timecards && item.timecards.length > 0) {
          for (const tc of item.timecards) {
            await db.execute(
              `INSERT INTO paycheck_timecards
                (paycheck_id, work_date, time_in, time_out, deduct_lunch, lunch_minutes, worked_minutes, notes)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [
                paycheckId,
                tc.work_date,
                tc.time_in,
                tc.time_out,
                tc.deduct_lunch,
                tc.lunch_minutes,
                tc.worked_minutes,
                tc.notes,
              ]
            );
          }
        }

        await advanceNextCheckNumber(db, input.bankAccountId, item.checkNumber);

        const ytdAfter = await getEmployeeYtdSummary(db, item.employeeId, taxYear);
        results.push({
          paycheckId,
          checkId,
          employeeId: item.employeeId,
          checkNumber: item.checkNumber,
          ytdAfter,
        });
      }

      return { payRunId, paychecks: results };
    } catch (err) {
      // Compensating cleanup for Tauri pooled SQLite runtime (no-op rollback if SQL tx already reverted)
      for (const checkId of createdCheckIds) {
        try {
          await db.execute(`DELETE FROM checks WHERE id = $1`, [checkId]);
        } catch {
          // Best-effort cleanup
        }
      }
      if (payRunId !== null) {
        try {
          await db.execute(`DELETE FROM pay_runs WHERE id = $1`, [payRunId]);
        } catch {
          // Best-effort cleanup
        }
      }
      if (originalNextCheckNumber !== null) {
        try {
          await db.execute(
            `UPDATE bank_accounts SET next_check_number = $1 WHERE id = $2`,
            [originalNextCheckNumber, input.bankAccountId]
          );
        } catch {
          // Best-effort cleanup
        }
      }
      throw err;
    }
  });
}

export interface PayRunSummary extends PayRun {
  paycheck_count: number;
  total_gross_cents: number;
  total_net_cents: number;
}

export async function listPayRuns(
  db: SqlDb,
  payerProfileId: number
): Promise<PayRunSummary[]> {
  return db.select<PayRunSummary[]>(
    `SELECT pr.*,
            COUNT(p.id) AS paycheck_count,
            COALESCE(SUM(CASE WHEN p.is_voided = 0 THEN p.gross_cents ELSE 0 END), 0) AS total_gross_cents,
            COALESCE(SUM(CASE WHEN p.is_voided = 0 THEN p.net_cents ELSE 0 END), 0) AS total_net_cents
     FROM pay_runs pr
     LEFT JOIN paychecks p ON p.pay_run_id = pr.id
     WHERE pr.payer_profile_id = $1
     GROUP BY pr.id
     ORDER BY pr.id DESC`,
    [payerProfileId]
  );
}

export async function getPayRunPaychecks(
  db: SqlDb,
  payRunId: number
): Promise<(Paycheck & { employee_name: string; check_number: string | null })[]> {
  return db.select(
    `SELECT p.*,
            (e.first_name || ' ' || e.last_name) AS employee_name,
            c.check_number AS check_number
     FROM paychecks p
     JOIN employees e ON e.id = p.employee_id
     LEFT JOIN checks c ON c.id = p.check_id
     WHERE p.pay_run_id = $1
     ORDER BY p.id ASC`,
    [payRunId]
  );
}

export async function listPaycheckTimecards(
  db: SqlDb,
  paycheckId: number
): Promise<PaycheckTimecard[]> {
  return db.select<PaycheckTimecard[]>(
    `SELECT * FROM paycheck_timecards
     WHERE paycheck_id = $1
     ORDER BY work_date ASC, id ASC`,
    [paycheckId]
  );
}

export async function loadPayrollDraft(
  db: SqlDb,
  payerProfileId: number
): Promise<PayrollDraftRecord | null> {
  const rows = await db.select<PayrollDraftRecord[]>(
    `SELECT * FROM payroll_drafts WHERE payer_profile_id = $1`,
    [payerProfileId]
  );
  return rows[0] ?? null;
}

export async function savePayrollDraft(
  db: SqlDb,
  payerProfileId: number,
  draftJson: string
): Promise<void> {
  await db.execute(
    `INSERT INTO payroll_drafts (payer_profile_id, draft_json, updated_at)
     VALUES ($1, $2, datetime('now'))
     ON CONFLICT (payer_profile_id) DO UPDATE SET
       draft_json = excluded.draft_json,
       updated_at = datetime('now')`,
    [payerProfileId, draftJson]
  );
}

export async function deletePayrollDraft(
  db: SqlDb,
  payerProfileId: number
): Promise<void> {
  await db.execute(
    `DELETE FROM payroll_drafts WHERE payer_profile_id = $1`,
    [payerProfileId]
  );
}

export interface PayRunDetailPaycheck extends Paycheck {
  employee_name: string;
  check_number: string | null;
  check_status: CheckStatus | null;
  layout_key: LayoutKey | null;
  print_mode: PrintMode | null;
  render_snapshot_json: string | null;
  timecards: PaycheckTimecard[];
  renderData: PayrollCheckRenderItem | null;
}

export interface PayRunDetails {
  run: PayRun;
  bank: BankAccount | null;
  paychecks: PayRunDetailPaycheck[];
}

export async function getPayRunDetails(
  db: SqlDb,
  payRunId: number
): Promise<PayRunDetails | null> {
  const runRows = await db.select<PayRun[]>(
    `SELECT * FROM pay_runs WHERE id = $1`,
    [payRunId]
  );
  const run = runRows[0];
  if (!run) return null;

  const bankRows = await db.select<BankAccount[]>(
    `SELECT * FROM bank_accounts WHERE id = $1`,
    [run.bank_account_id]
  );
  const bank = bankRows[0] ?? null;

  const pcRows = await db.select<
    (Paycheck & {
      employee_name: string;
      check_number: string | null;
      check_status: CheckStatus | null;
      layout_key: LayoutKey | null;
      print_mode: PrintMode | null;
      render_snapshot_json: string | null;
    })[]
  >(
    `SELECT p.*,
            (e.first_name || ' ' || e.last_name) AS employee_name,
            c.check_number AS check_number,
            c.status AS check_status,
            c.layout_key AS layout_key,
            c.print_mode AS print_mode,
            c.render_snapshot_json AS render_snapshot_json
     FROM paychecks p
     JOIN employees e ON e.id = p.employee_id
     LEFT JOIN checks c ON c.id = p.check_id
     WHERE p.pay_run_id = $1
     ORDER BY p.id ASC`,
    [payRunId]
  );

  const paychecks: PayRunDetailPaycheck[] = [];
  for (const row of pcRows) {
    const [timecards, renderData] = await Promise.all([
      listPaycheckTimecards(db, row.id),
      getPayrollCheckRenderData(db, row.id),
    ]);
    paychecks.push({
      ...row,
      timecards,
      renderData,
    });
  }

  return { run, bank, paychecks };
}

export interface LastEmployeeHours {
  regularHoursHundredths: number;
  overtimeHoursHundredths: number;
}

export async function getLastEmployeeHoursMap(
  db: SqlDb,
  payerProfileId: number
): Promise<Record<number, LastEmployeeHours>> {
  const latestRows = await db.select<{ employee_id: number; paycheck_id: number }[]>(
    `SELECT p.employee_id, p.id AS paycheck_id
     FROM paychecks p
     JOIN pay_runs pr ON pr.id = p.pay_run_id
     WHERE pr.payer_profile_id = $1
       AND p.is_voided = 0
       AND p.id = (
         SELECT p2.id
         FROM paychecks p2
         JOIN pay_runs pr2 ON pr2.id = p2.pay_run_id
         WHERE pr2.payer_profile_id = $1
           AND p2.employee_id = p.employee_id
           AND p2.is_voided = 0
         ORDER BY p2.pay_date DESC, p2.id DESC
         LIMIT 1
       )`,
    [payerProfileId]
  );

  const result: Record<number, LastEmployeeHours> = {};
  for (const row of latestRows) {
    const earnings = await db.select<
      { label: string; code: string | null; hours_hundredths: number }[]
    >(
      `SELECT pe.label, et.code, pe.hours_hundredths
       FROM paycheck_earnings pe
       LEFT JOIN earning_types et ON et.id = pe.earning_type_id
       WHERE pe.paycheck_id = $1`,
      [row.paycheck_id]
    );
    let regularHoursHundredths = 0;
    let overtimeHoursHundredths = 0;
    for (const e of earnings) {
      if (e.hours_hundredths <= 0) continue;
      const isOt =
        e.code === "OVERTIME" || e.label.trim().toLowerCase().includes("overtime");
      if (isOt) {
        overtimeHoursHundredths += e.hours_hundredths;
      } else {
        regularHoursHundredths += e.hours_hundredths;
      }
    }
    result[row.employee_id] = {
      regularHoursHundredths,
      overtimeHoursHundredths,
    };
  }
  return result;
}
