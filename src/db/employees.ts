import type { SqlDb } from "./profiles";
import type {
  CalcMode,
  Employee,
  EmployeeDeductionDefault,
  EmployeeRateHistory,
  PayFrequency,
  PayType,
  YtdItemKind,
  YtdOpeningBalance,
} from "./types";

export interface EmployeeRateChangeOptions {
  effectiveDate?: string;
  reason?: string;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export interface EmployeeInput {
  first_name: string;
  last_name: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  zip: string;
  ssn: string;
  pay_frequency: PayFrequency;
  pay_type: PayType;
  hourly_rate_cents: number;
  annual_salary_cents: number;
  overtime_multiplier_bp: number;
  is_active: 0 | 1;
}

export async function listEmployees(
  db: SqlDb,
  payerProfileId: number,
  activeOnly = false
): Promise<Employee[]> {
  return db.select<Employee[]>(
    `SELECT * FROM employees
     WHERE payer_profile_id = $1 ${activeOnly ? "AND is_active = 1" : ""}
     ORDER BY last_name COLLATE NOCASE ASC, first_name COLLATE NOCASE ASC`,
    [payerProfileId]
  );
}

export async function listEmployeeRateHistory(
  db: SqlDb,
  employeeId: number
): Promise<EmployeeRateHistory[]> {
  return db.select<EmployeeRateHistory[]>(
    `SELECT * FROM employee_rate_history
     WHERE employee_id = $1
     ORDER BY effective_date DESC, id DESC`,
    [employeeId]
  );
}

export async function recordEmployeeRateHistory(
  db: SqlDb,
  input: {
    employee_id: number;
    pay_type: PayType;
    pay_frequency: PayFrequency;
    hourly_rate_cents: number;
    annual_salary_cents: number;
    overtime_multiplier_bp: number;
    effective_date: string;
    reason: string;
  }
): Promise<number> {
  const result = await db.execute(
    `INSERT INTO employee_rate_history (
      employee_id, pay_type, pay_frequency, hourly_rate_cents,
      annual_salary_cents, overtime_multiplier_bp, effective_date, reason
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      input.employee_id,
      input.pay_type,
      input.pay_frequency,
      Math.max(0, Math.round(input.hourly_rate_cents)),
      Math.max(0, Math.round(input.annual_salary_cents)),
      Math.max(10000, Math.round(input.overtime_multiplier_bp)),
      input.effective_date.trim() || todayIso(),
      input.reason.trim(),
    ]
  );
  return Number(result.lastInsertId);
}

export async function updateEmployeeRateHistory(
  db: SqlDb,
  id: number,
  input: {
    effective_date: string;
    reason: string;
  }
): Promise<void> {
  await db.execute(
    `UPDATE employee_rate_history
     SET effective_date = $1,
         reason = $2
     WHERE id = $3`,
    [input.effective_date.trim() || todayIso(), input.reason.trim(), id]
  );
}

export async function deleteEmployeeRateHistory(
  db: SqlDb,
  id: number
): Promise<void> {
  await db.execute(`DELETE FROM employee_rate_history WHERE id = $1`, [id]);
}

export async function createEmployee(
  db: SqlDb,
  payerProfileId: number,
  input: EmployeeInput,
  options?: EmployeeRateChangeOptions
): Promise<number> {
  const hourly = Math.max(0, Math.round(input.hourly_rate_cents));
  const salary = Math.max(0, Math.round(input.annual_salary_cents));
  const otBp = Math.max(10000, Math.round(input.overtime_multiplier_bp));

  const result = await db.execute(
    `INSERT INTO employees (
      payer_profile_id, first_name, last_name, address_line1, address_line2,
      city, state, zip, ssn, pay_frequency, pay_type,
      hourly_rate_cents, annual_salary_cents, overtime_multiplier_bp, is_active
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      payerProfileId,
      input.first_name.trim(),
      input.last_name.trim(),
      input.address_line1.trim(),
      input.address_line2.trim(),
      input.city.trim(),
      input.state.trim(),
      input.zip.trim(),
      input.ssn.trim(),
      input.pay_frequency,
      input.pay_type,
      hourly,
      salary,
      otBp,
      input.is_active,
    ]
  );
  const newId = Number(result.lastInsertId);
  await recordEmployeeRateHistory(db, {
    employee_id: newId,
    pay_type: input.pay_type,
    pay_frequency: input.pay_frequency,
    hourly_rate_cents: hourly,
    annual_salary_cents: salary,
    overtime_multiplier_bp: otBp,
    effective_date: options?.effectiveDate || todayIso(),
    reason: options?.reason ?? "Initial rate",
  });
  return newId;
}

export async function updateEmployee(
  db: SqlDb,
  id: number,
  input: EmployeeInput,
  options?: EmployeeRateChangeOptions
): Promise<void> {
  const existingRows = await db.select<
    Pick<
      Employee,
      | "pay_type"
      | "pay_frequency"
      | "hourly_rate_cents"
      | "annual_salary_cents"
      | "overtime_multiplier_bp"
      | "created_at"
    >[]
  >(
    `SELECT pay_type, pay_frequency, hourly_rate_cents, annual_salary_cents, overtime_multiplier_bp, created_at
     FROM employees WHERE id = $1`,
    [id]
  );
  const prev = existingRows[0];

  const hourly = Math.max(0, Math.round(input.hourly_rate_cents));
  const salary = Math.max(0, Math.round(input.annual_salary_cents));
  const otBp = Math.max(10000, Math.round(input.overtime_multiplier_bp));

  await db.execute(
    `UPDATE employees
     SET first_name = $1,
         last_name = $2,
         address_line1 = $3,
         address_line2 = $4,
         city = $5,
         state = $6,
         zip = $7,
         ssn = $8,
         pay_frequency = $9,
         pay_type = $10,
         hourly_rate_cents = $11,
         annual_salary_cents = $12,
         overtime_multiplier_bp = $13,
         is_active = $14
     WHERE id = $15`,
    [
      input.first_name.trim(),
      input.last_name.trim(),
      input.address_line1.trim(),
      input.address_line2.trim(),
      input.city.trim(),
      input.state.trim(),
      input.zip.trim(),
      input.ssn.trim(),
      input.pay_frequency,
      input.pay_type,
      hourly,
      salary,
      otBp,
      input.is_active,
      id,
    ]
  );

  if (
    prev &&
    (prev.pay_type !== input.pay_type ||
      prev.pay_frequency !== input.pay_frequency ||
      prev.hourly_rate_cents !== hourly ||
      prev.annual_salary_cents !== salary ||
      prev.overtime_multiplier_bp !== otBp)
  ) {
    const countRows = await db.select<{ cnt: number }[]>(
      `SELECT COUNT(*) AS cnt FROM employee_rate_history WHERE employee_id = $1`,
      [id]
    );
    if (Number(countRows[0]?.cnt ?? 0) === 0) {
      await recordEmployeeRateHistory(db, {
        employee_id: id,
        pay_type: prev.pay_type,
        pay_frequency: prev.pay_frequency,
        hourly_rate_cents: prev.hourly_rate_cents,
        annual_salary_cents: prev.annual_salary_cents,
        overtime_multiplier_bp: prev.overtime_multiplier_bp,
        effective_date:
          prev.created_at && prev.created_at.length >= 10
            ? prev.created_at.slice(0, 10)
            : todayIso(),
        reason: "Initial rate",
      });
    }
    await recordEmployeeRateHistory(db, {
      employee_id: id,
      pay_type: input.pay_type,
      pay_frequency: input.pay_frequency,
      hourly_rate_cents: hourly,
      annual_salary_cents: salary,
      overtime_multiplier_bp: otBp,
      effective_date: options?.effectiveDate || todayIso(),
      reason: options?.reason ?? "",
    });
  }
}

export async function listEmployeeDeductionDefaults(
  db: SqlDb,
  employeeId: number
): Promise<EmployeeDeductionDefault[]> {
  return db.select<EmployeeDeductionDefault[]>(
    `SELECT * FROM employee_deduction_defaults WHERE employee_id = $1`,
    [employeeId]
  );
}

export async function saveEmployeeDeductionDefault(
  db: SqlDb,
  employeeId: number,
  input: {
    deduction_type_id: number;
    calc_mode: CalcMode;
    fixed_amount_cents: number;
    rate_bp: number;
    is_enabled: 0 | 1;
  }
): Promise<void> {
  await db.execute(
    `INSERT INTO employee_deduction_defaults
      (employee_id, deduction_type_id, calc_mode, fixed_amount_cents, rate_bp, is_enabled)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (employee_id, deduction_type_id) DO UPDATE SET
       calc_mode = excluded.calc_mode,
       fixed_amount_cents = excluded.fixed_amount_cents,
       rate_bp = excluded.rate_bp,
       is_enabled = excluded.is_enabled`,
    [
      employeeId,
      input.deduction_type_id,
      input.calc_mode,
      Math.max(0, Math.round(input.fixed_amount_cents)),
      Math.max(0, Math.round(input.rate_bp)),
      input.is_enabled,
    ]
  );
}

export async function listYtdOpeningBalances(
  db: SqlDb,
  employeeId: number,
  taxYear: number
): Promise<YtdOpeningBalance[]> {
  return db.select<YtdOpeningBalance[]>(
    `SELECT * FROM ytd_opening_balances
     WHERE employee_id = $1 AND tax_year = $2`,
    [employeeId, taxYear]
  );
}

export async function saveYtdOpeningBalance(
  db: SqlDb,
  input: {
    employee_id: number;
    tax_year: number;
    item_kind: YtdItemKind;
    item_type_id: number;
    amount_cents: number;
  }
): Promise<void> {
  await db.execute(
    `INSERT INTO ytd_opening_balances
      (employee_id, tax_year, item_kind, item_type_id, amount_cents)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (employee_id, tax_year, item_kind, item_type_id) DO UPDATE SET
       amount_cents = excluded.amount_cents`,
    [
      input.employee_id,
      input.tax_year,
      input.item_kind,
      input.item_type_id,
      Math.max(0, Math.round(input.amount_cents)),
    ]
  );
}

export function employeeFullName(employee: Pick<Employee, "first_name" | "last_name">): string {
  return `${employee.first_name} ${employee.last_name}`.trim();
}
