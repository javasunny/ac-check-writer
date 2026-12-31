import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  seedCompanyProfileDefaults,
  SYSTEM_DEDUCTION_TYPES,
  SYSTEM_EARNING_TYPES,
} from "./seedDefaults";

const EXPECTED_TABLES = [
  "payer_profiles",
  "bank_accounts",
  "payees",
  "checks",
  "employees",
  "earning_types",
  "deduction_types",
  "employee_deduction_defaults",
  "pay_runs",
  "paychecks",
  "paycheck_earnings",
  "paycheck_deductions",
  "ytd_opening_balances",
  "settings",
];

describe("system payroll seed definitions", () => {
  it("includes Regular and Overtime earning types", () => {
    expect(SYSTEM_EARNING_TYPES.map((e) => e.name)).toEqual([
      "Regular",
      "Overtime",
    ]);
  });

  it("includes all 7 default deduction templates with correct statutory rates", () => {
    expect(SYSTEM_DEDUCTION_TYPES.map((d) => d.name)).toEqual([
      "Federal Income Tax",
      "Social Security",
      "Medicare",
      "State Tax",
      "Local Tax",
      "401k",
      "Health Insurance",
    ]);

    const ss = SYSTEM_DEDUCTION_TYPES.find((d) => d.code === "SS_TAX");
    const medicare = SYSTEM_DEDUCTION_TYPES.find((d) => d.code === "MEDICARE");
    expect(ss?.default_rate_bp).toBe(620); // 6.2%
    expect(medicare?.default_rate_bp).toBe(145); // 1.45%
  });

  it("executes insert statements for every earning and deduction default", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    await seedCompanyProfileDefaults({ execute }, 42);
    expect(execute).toHaveBeenCalledTimes(
      SYSTEM_EARNING_TYPES.length + SYSTEM_DEDUCTION_TYPES.length
    );
    expect(execute.mock.calls[0][1][0]).toBe(42);
  });
});

describe("initial SQLite migration", () => {
  const sql = readFileSync(
    resolve(process.cwd(), "src-tauri/migrations/0001_initial.sql"),
    "utf-8"
  );

  it("creates all 14 required tables", () => {
    const created = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS\s+(\w+)/gi)].map(
      (m) => m[1]
    );
    expect(created).toEqual(EXPECTED_TABLES);
  });

  it("seeds backup retention count and SS wage base defaults", () => {
    expect(sql).toContain("'backup_retention_count', '10'");
    expect(sql).toContain("'ss_wage_base_2025'");
    expect(sql).toContain("'ss_wage_base_2026'");
  });
});
