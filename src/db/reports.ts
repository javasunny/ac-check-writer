import { getEmployeeYtdSummary } from "./payroll";
import type { SqlDb } from "./profiles";
import type { CheckRecord, CheckStatus } from "./types";

export interface PayrollRegisterRow {
  paycheck_id: number;
  pay_date: string;
  period_start: string;
  period_end: string;
  check_number: string;
  employee_name: string;
  gross_cents: number;
  total_deductions_cents: number;
  net_cents: number;
  is_voided: 0 | 1;
}

export async function getPayrollRegisterReport(
  db: SqlDb,
  payerProfileId: number,
  startDate?: string,
  endDate?: string
): Promise<PayrollRegisterRow[]> {
  const conds = ["pr.payer_profile_id = $1"];
  const params: unknown[] = [payerProfileId];
  let idx = 2;

  if (startDate?.trim()) {
    conds.push(`p.pay_date >= $${idx++}`);
    params.push(startDate.trim());
  }
  if (endDate?.trim()) {
    conds.push(`p.pay_date <= $${idx++}`);
    params.push(endDate.trim());
  }

  return db.select<PayrollRegisterRow[]>(
    `SELECT p.id AS paycheck_id,
            p.pay_date,
            p.period_start,
            p.period_end,
            COALESCE(c.check_number, '') AS check_number,
            (e.first_name || ' ' || e.last_name) AS employee_name,
            p.gross_cents,
            p.total_deductions_cents,
            p.net_cents,
            p.is_voided
     FROM paychecks p
     JOIN pay_runs pr ON pr.id = p.pay_run_id
     JOIN employees e ON e.id = p.employee_id
     LEFT JOIN checks c ON c.id = p.check_id
     WHERE ${conds.join(" AND ")}
     ORDER BY p.pay_date DESC, p.id DESC`,
    params
  );
}

export interface EmployeeAnnualSummaryRow {
  employee_id: number;
  employee_name: string;
  ssn: string;
  gross_cents: number;
  federal_tax_cents: number;
  ss_tax_cents: number;
  medicare_tax_cents: number;
  state_tax_cents: number;
  local_tax_cents: number;
  other_deductions_cents: number;
  total_deductions_cents: number;
  net_cents: number;
}

export async function getEmployeeAnnualSummaryReport(
  db: SqlDb,
  payerProfileId: number,
  taxYear: number
): Promise<EmployeeAnnualSummaryRow[]> {
  const employees = await db.select<
    { id: number; first_name: string; last_name: string; ssn: string }[]
  >(
    `SELECT id, first_name, last_name, ssn
     FROM employees
     WHERE payer_profile_id = $1
     ORDER BY last_name COLLATE NOCASE ASC, first_name COLLATE NOCASE ASC`,
    [payerProfileId]
  );

  const rows: EmployeeAnnualSummaryRow[] = [];
  for (const emp of employees) {
    const ytd = await getEmployeeYtdSummary(db, emp.id, taxYear);
    if (ytd.grossCents === 0 && ytd.totalDeductionsCents === 0) {
      continue;
    }
    const byCode = ytd.deductionsByCode ?? {};
    const fed = byCode["FED_TAX"] ?? ytd.deductionsByLabel["Federal Income Tax"] ?? 0;
    const ss = byCode["SS_TAX"] ?? ytd.deductionsByLabel["Social Security"] ?? 0;
    const med = byCode["MEDICARE"] ?? ytd.deductionsByLabel["Medicare"] ?? 0;
    const state = byCode["STATE_TAX"] ?? ytd.deductionsByLabel["State Tax"] ?? 0;
    const local = byCode["LOCAL_TAX"] ?? ytd.deductionsByLabel["Local Tax"] ?? 0;
    const other = Math.max(0, ytd.totalDeductionsCents - (fed + ss + med + state + local));

    rows.push({
      employee_id: emp.id,
      employee_name: `${emp.first_name} ${emp.last_name}`.trim(),
      ssn: emp.ssn,
      gross_cents: ytd.grossCents,
      federal_tax_cents: fed,
      ss_tax_cents: ss,
      medicare_tax_cents: med,
      state_tax_cents: state,
      local_tax_cents: local,
      other_deductions_cents: other,
      total_deductions_cents: ytd.totalDeductionsCents,
      net_cents: ytd.netCents,
    });
  }

  return rows;
}

export type QuarterFilter = "all" | "1" | "2" | "3" | "4";

export interface QuarterlyTaxSummaryRow {
  tax_name: string;
  employee_count: number;
  paycheck_count: number;
  amount_cents: number;
}

export interface QuarterlyTaxSummaryResult {
  gross_cents: number;
  paycheck_count: number;
  taxes: QuarterlyTaxSummaryRow[];
}

function quarterBounds(taxYear: number, quarter: QuarterFilter): [string, string] {
  switch (quarter) {
    case "1":
      return [`${taxYear}-01-01`, `${taxYear}-03-31`];
    case "2":
      return [`${taxYear}-04-01`, `${taxYear}-06-30`];
    case "3":
      return [`${taxYear}-07-01`, `${taxYear}-09-30`];
    case "4":
      return [`${taxYear}-10-01`, `${taxYear}-12-31`];
    default:
      return [`${taxYear}-01-01`, `${taxYear}-12-31`];
  }
}

export async function getQuarterlyTaxSummaryReport(
  db: SqlDb,
  payerProfileId: number,
  taxYear: number,
  quarter: QuarterFilter
): Promise<QuarterlyTaxSummaryResult> {
  const [startDate, endDate] = quarterBounds(taxYear, quarter);

  const grossRows = await db.select<{ gross_cents: number; cnt: number }[]>(
    `SELECT COALESCE(SUM(p.gross_cents), 0) AS gross_cents,
            COUNT(p.id) AS cnt
     FROM paychecks p
     JOIN pay_runs pr ON pr.id = p.pay_run_id
     WHERE pr.payer_profile_id = $1
       AND p.is_voided = 0
       AND p.pay_date >= $2
       AND p.pay_date <= $3`,
    [payerProfileId, startDate, endDate]
  );

  const taxRows = await db.select<QuarterlyTaxSummaryRow[]>(
    `SELECT pd.label AS tax_name,
            COUNT(DISTINCT p.employee_id) AS employee_count,
            COUNT(DISTINCT p.id) AS paycheck_count,
            COALESCE(SUM(pd.amount_cents), 0) AS amount_cents
     FROM paycheck_deductions pd
     JOIN paychecks p ON p.id = pd.paycheck_id
     JOIN pay_runs pr ON pr.id = p.pay_run_id
     LEFT JOIN deduction_types dt ON dt.id = pd.deduction_type_id
     WHERE pr.payer_profile_id = $1
       AND p.is_voided = 0
       AND p.pay_date >= $2
       AND p.pay_date <= $3
       AND (dt.category = 'tax' OR dt.category IS NULL)
     GROUP BY pd.label
     ORDER BY pd.label ASC`,
    [payerProfileId, startDate, endDate]
  );

  return {
    gross_cents: grossRows[0]?.gross_cents ?? 0,
    paycheck_count: grossRows[0]?.cnt ?? 0,
    taxes: taxRows,
  };
}

export async function getCheckRegisterReport(
  db: SqlDb,
  payerProfileId: number,
  startDate?: string,
  endDate?: string,
  status: CheckStatus | "all" = "all"
): Promise<CheckRecord[]> {
  const conds = ["payer_profile_id = $1"];
  const params: unknown[] = [payerProfileId];
  let idx = 2;

  if (startDate?.trim()) {
    conds.push(`check_date >= $${idx++}`);
    params.push(startDate.trim());
  }
  if (endDate?.trim()) {
    conds.push(`check_date <= $${idx++}`);
    params.push(endDate.trim());
  }
  if (status !== "all") {
    conds.push(`status = $${idx++}`);
    params.push(status);
  }

  return db.select<CheckRecord[]>(
    `SELECT * FROM checks WHERE ${conds.join(" AND ")} ORDER BY check_date ASC, id ASC`,
    params
  );
}

export const IRS_1099_NEC_THRESHOLD_CENTS = 60_000; // $600.00

export interface Vendor1099SummaryRow {
  payee_id: number;
  payee_name: string;
  tax_id: string;
  address: string;
  check_count: number;
  total_cents: number;
  meets_threshold: boolean;
}

export async function get1099NecSummaryReport(
  db: SqlDb,
  payerProfileId: number,
  taxYear: number
): Promise<Vendor1099SummaryRow[]> {
  const yearStart = `${taxYear}-01-01`;
  const yearEnd = `${taxYear}-12-31`;

  const rawRows = await db.select<
    {
      payee_id: number;
      payee_name: string;
      tax_id: string;
      address_line1: string;
      city: string;
      state: string;
      zip: string;
      check_count: number;
      total_cents: number;
    }[]
  >(
    `SELECT p.id AS payee_id,
            p.name AS payee_name,
            p.tax_id,
            p.address_line1,
            p.city,
            p.state,
            p.zip,
            COUNT(c.id) AS check_count,
            COALESCE(SUM(c.amount_cents), 0) AS total_cents
     FROM payees p
     JOIN checks c ON c.payee_id = p.id
     WHERE p.payer_profile_id = $1
       AND p.is_1099_eligible = 1
       AND c.check_type = 'regular'
       AND c.status != 'voided'
       AND c.check_date >= $2
       AND c.check_date <= $3
     GROUP BY p.id
     ORDER BY total_cents DESC, p.name COLLATE NOCASE ASC`,
    [payerProfileId, yearStart, yearEnd]
  );

  return rawRows.map((r) => ({
    payee_id: r.payee_id,
    payee_name: r.payee_name,
    tax_id: r.tax_id,
    address: [r.address_line1, r.city, [r.state, r.zip].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", "),
    check_count: Number(r.check_count),
    total_cents: Number(r.total_cents),
    meets_threshold: Number(r.total_cents) >= IRS_1099_NEC_THRESHOLD_CENTS,
  }));
}

export interface CpaMonthlySummaryRow {
  employee_id: number;
  employee_name: string;
  paycheck_count: number;
  total_hours_hundredths: number;
  gross_cents: number;
  fica_cents: number;
  state_tax_cents: number;
  other_deductions_cents: number;
  net_cents: number;
}

export interface CpaMonthlyTotals {
  paycheck_count: number;
  total_hours_hundredths: number;
  gross_cents: number;
  fica_cents: number;
  state_tax_cents: number;
  other_deductions_cents: number;
  net_cents: number;
}

export interface CpaMonthlySummaryResult {
  year: number;
  month: number;
  rows: CpaMonthlySummaryRow[];
  totals: CpaMonthlyTotals;
}

/**
 * Single-table monthly summary for the CPA, grouped by Pay Date (non-voided checks only).
 * Combines Social Security + Medicare into a single `fica_cents` column.
 */
export async function getCpaMonthlySummaryReport(
  db: SqlDb,
  payerProfileId: number,
  year: number,
  month: number
): Promise<CpaMonthlySummaryResult> {
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(year, month, 0).getDate();
  const startDate = `${year}-${mm}-01`;
  const endDate = `${year}-${mm}-${String(lastDay).padStart(2, "0")}`;

  const paychecks = await db.select<
    {
      paycheck_id: number;
      employee_id: number;
      employee_name: string;
      gross_cents: number;
      total_deductions_cents: number;
      net_cents: number;
    }[]
  >(
    `SELECT p.id AS paycheck_id,
            p.employee_id,
            (e.first_name || ' ' || e.last_name) AS employee_name,
            p.gross_cents,
            p.total_deductions_cents,
            p.net_cents
     FROM paychecks p
     JOIN pay_runs pr ON pr.id = p.pay_run_id
     JOIN employees e ON e.id = p.employee_id
     WHERE pr.payer_profile_id = $1
       AND p.is_voided = 0
       AND p.pay_date >= $2
       AND p.pay_date <= $3
     ORDER BY e.last_name COLLATE NOCASE ASC, e.first_name COLLATE NOCASE ASC, p.pay_date ASC`,
    [payerProfileId, startDate, endDate]
  );

  const byEmployee = new Map<number, CpaMonthlySummaryRow>();

  for (const pc of paychecks) {
    let row = byEmployee.get(pc.employee_id);
    if (!row) {
      row = {
        employee_id: pc.employee_id,
        employee_name: pc.employee_name.trim(),
        paycheck_count: 0,
        total_hours_hundredths: 0,
        gross_cents: 0,
        fica_cents: 0,
        state_tax_cents: 0,
        other_deductions_cents: 0,
        net_cents: 0,
      };
      byEmployee.set(pc.employee_id, row);
    }

    row.paycheck_count += 1;
    row.gross_cents += Number(pc.gross_cents);
    row.net_cents += Number(pc.net_cents);

    const hoursRows = await db.select<{ total_hours: number }[]>(
      `SELECT COALESCE(SUM(hours_hundredths), 0) AS total_hours
       FROM paycheck_earnings
       WHERE paycheck_id = $1`,
      [pc.paycheck_id]
    );
    row.total_hours_hundredths += Number(hoursRows[0]?.total_hours ?? 0);

    const dedRows = await db.select<
      { code: string | null; label: string; amount_cents: number }[]
    >(
      `SELECT dt.code, pd.label, pd.amount_cents
       FROM paycheck_deductions pd
       LEFT JOIN deduction_types dt ON dt.id = pd.deduction_type_id
       WHERE pd.paycheck_id = $1`,
      [pc.paycheck_id]
    );

    let matchedFica = 0;
    let matchedState = 0;
    for (const d of dedRows) {
      const code = (d.code ?? "").toUpperCase();
      const labelLower = d.label.trim().toLowerCase();
      const amt = Number(d.amount_cents);
      if (
        code === "SS_TAX" ||
        code === "MEDICARE" ||
        /social security|medicare|\bfica\b/.test(labelLower)
      ) {
        matchedFica += amt;
      } else if (
        code === "STATE_TAX" ||
        /state tax|withholding/.test(labelLower)
      ) {
        matchedState += amt;
      }
    }

    row.fica_cents += matchedFica;
    row.state_tax_cents += matchedState;
    row.other_deductions_cents += Math.max(
      0,
      Number(pc.total_deductions_cents) - matchedFica - matchedState
    );
  }

  const rows = Array.from(byEmployee.values());
  const totals: CpaMonthlyTotals = rows.reduce(
    (acc, r) => ({
      paycheck_count: acc.paycheck_count + r.paycheck_count,
      total_hours_hundredths: acc.total_hours_hundredths + r.total_hours_hundredths,
      gross_cents: acc.gross_cents + r.gross_cents,
      fica_cents: acc.fica_cents + r.fica_cents,
      state_tax_cents: acc.state_tax_cents + r.state_tax_cents,
      other_deductions_cents: acc.other_deductions_cents + r.other_deductions_cents,
      net_cents: acc.net_cents + r.net_cents,
    }),
    {
      paycheck_count: 0,
      total_hours_hundredths: 0,
      gross_cents: 0,
      fica_cents: 0,
      state_tax_cents: 0,
      other_deductions_cents: 0,
      net_cents: 0,
    }
  );

  return { year, month, rows, totals };
}
