import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import { validateBackupSqliteBytes } from "./backup";
import { createMemorySqliteDb } from "./browserSqlite";
import { listExpenseCategories } from "./categories";
import { listEmployeeRateHistory } from "./employees";
import { LATEST_MIGRATION_VERSION, MIGRATIONS } from "./migrations";
import {
  getEmployeeYtdSummaryAsOf,
  getPayrollCheckRenderData,
} from "./payroll";
import {
  get1099NecSummaryReport,
  getEmployeeAnnualSummaryReport,
  getQuarterlyTaxSummaryReport,
} from "./reports";
import { parseCheckRenderSnapshot } from "./snapshots";

const wasmBuf = readFileSync(
  resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm")
);
const wasmBinary = wasmBuf.buffer.slice(
  wasmBuf.byteOffset,
  wasmBuf.byteOffset + wasmBuf.byteLength
);

describe("historical database compatibility & backup validation", () => {
  it("upgrades a v0.1.0 (0001_initial) database through all migrations without data loss", async () => {
    const v1Migration = MIGRATIONS.find((m) => m.version === 1)!;
    const laterMigrations = MIGRATIONS.filter((m) => m.version > 1);
    expect(laterMigrations.length).toBeGreaterThanOrEqual(5);

    const db = await createMemorySqliteDb({
      initialSql: v1Migration.sql,
      wasmBinary,
    });

    // Seed synthetic v0.1.0 data strictly using the original 0001 schema columns
    const profileRes = await db.execute(
      `INSERT INTO payer_profiles (type, name, address_line1, city, state, zip, phone, default_layout)
       VALUES ('company', 'Legacy Demo LLC', '100 Old Rd', 'Springfield', 'IL', '62701', '217-555-0101', 'check-top')`
    );
    const profileId = Number(profileRes.lastInsertId);

    const bankRes = await db.execute(
      `INSERT INTO bank_accounts (payer_profile_id, bank_name, routing_number, account_number, next_check_number, is_default)
       VALUES ($1, 'Legacy Bank', '021000021', '999888777', 1010, 1)`,
      [profileId]
    );
    const bankId = Number(bankRes.lastInsertId);

    const payeeRes = await db.execute(
      `INSERT INTO payees (payer_profile_id, name, city, state, zip, default_memo)
       VALUES ($1, 'Legacy Vendor LLC', 'Chicago', 'IL', '60601', 'Retainer')`,
      [profileId]
    );
    const payeeId = Number(payeeRes.lastInsertId);

    await db.execute(
      `INSERT INTO checks (
        payer_profile_id, bank_account_id, check_number, check_date,
        payee_name, payee_id, amount_cents, amount_words, memo,
        check_type, print_mode, layout_key, status
      ) VALUES ($1, $2, '1001', '2026-01-10', 'Legacy Vendor LLC', $3, 125000, 'One Thousand Two Hundred Fifty and 00/100', 'Jan retainer', 'regular', 'blank', 'check-top', 'cleared')`,
      [profileId, bankId, payeeId]
    );

    const empRes = await db.execute(
      `INSERT INTO employees (
        payer_profile_id, first_name, last_name, ssn, pay_frequency, pay_type,
        hourly_rate_cents, annual_salary_cents, overtime_multiplier_bp, is_active, created_at
      ) VALUES ($1, 'Jane', 'Legacy', '123-45-6789', 'biweekly', 'hourly', 3000, 0, 15000, 1, '2026-01-02 09:00:00')`,
      [profileId]
    );
    const empId = Number(empRes.lastInsertId);

    const regEarn = await db.execute(
      `INSERT INTO earning_types (payer_profile_id, code, name, is_system, sort_order, is_active)
       VALUES ($1, 'REGULAR', 'Regular', 1, 10, 1)`,
      [profileId]
    );
    const fedDed = await db.execute(
      `INSERT INTO deduction_types (payer_profile_id, code, name, category, default_rate_bp, is_system, sort_order, is_active)
       VALUES ($1, 'FED_TAX', 'Federal Income Tax', 'tax', 0, 1, 10, 1)`,
      [profileId]
    );
    const stateDed = await db.execute(
      `INSERT INTO deduction_types (payer_profile_id, code, name, category, default_rate_bp, is_system, sort_order, is_active)
       VALUES ($1, 'STATE_TAX', 'State Tax', 'tax', 495, 1, 40, 1)`,
      [profileId]
    );
    const k401Ded = await db.execute(
      `INSERT INTO deduction_types (payer_profile_id, code, name, category, default_rate_bp, is_system, sort_order, is_active)
       VALUES ($1, '401K', '401k', 'pretax', 0, 1, 60, 1)`,
      [profileId]
    );

    const runRes = await db.execute(
      `INSERT INTO pay_runs (payer_profile_id, bank_account_id, period_start, period_end, pay_date, status)
       VALUES ($1, $2, '2026-01-04', '2026-01-17', '2026-01-23', 'finalized')`,
      [profileId, bankId]
    );
    const payRunId = Number(runRes.lastInsertId);

    const prCheckRes = await db.execute(
      `INSERT INTO checks (
        payer_profile_id, bank_account_id, check_number, check_date,
        payee_name, amount_cents, amount_words, memo, check_type, print_mode, layout_key, status
      ) VALUES ($1, $2, '1002', '2026-01-23', 'Jane Legacy', 180000, 'One Thousand Eight Hundred and 00/100', 'Payroll', 'payroll', 'blank', 'check-top', 'printed')`,
      [profileId, bankId]
    );
    const prCheckId = Number(prCheckRes.lastInsertId);

    const pcRes = await db.execute(
      `INSERT INTO paychecks (
        pay_run_id, employee_id, check_id, tax_year, period_start, period_end, pay_date,
        gross_cents, total_deductions_cents, net_cents, is_voided
      ) VALUES ($1, $2, $3, 2026, '2026-01-04', '2026-01-17', '2026-01-23', 240000, 60000, 180000, 0)`,
      [payRunId, empId, prCheckId]
    );
    const paycheckId = Number(pcRes.lastInsertId);
    await db.execute(`UPDATE checks SET paycheck_id = $1 WHERE id = $2`, [paycheckId, prCheckId]);

    await db.execute(
      `INSERT INTO paycheck_earnings (paycheck_id, earning_type_id, label, hours_hundredths, rate_cents, amount_cents)
       VALUES ($1, $2, 'Regular', 8000, 3000, 240000)`,
      [paycheckId, Number(regEarn.lastInsertId)]
    );
    await db.execute(
      `INSERT INTO paycheck_deductions (paycheck_id, deduction_type_id, label, calc_mode, rate_bp, amount_cents)
       VALUES ($1, $2, 'Federal Income Tax', 'fixed', 0, 20000)`,
      [paycheckId, Number(fedDed.lastInsertId)]
    );
    // Simulate a renamed label on STATE_TAX to prove reports match by code first
    await db.execute(
      `INSERT INTO paycheck_deductions (paycheck_id, deduction_type_id, label, calc_mode, rate_bp, amount_cents)
       VALUES ($1, $2, 'IL State Tax', 'percent', 495, 11880)`,
      [paycheckId, Number(stateDed.lastInsertId)]
    );
    // Pre-tax 401k deduction must be excluded from Form 941 Quarterly Tax Summary
    await db.execute(
      `INSERT INTO paycheck_deductions (paycheck_id, deduction_type_id, label, calc_mode, rate_bp, amount_cents)
       VALUES ($1, $2, '401k', 'fixed', 0, 28120)`,
      [paycheckId, Number(k401Ded.lastInsertId)]
    );

    // Apply all subsequent migrations in order
    for (const mig of laterMigrations) {
      await db.execute(mig.sql);
    }

    const integrity = await db.select<{ integrity_check: string }[]>("PRAGMA integrity_check;");
    expect(integrity[0]?.integrity_check).toBe("ok");

    const fkErrors = await db.select<unknown[]>("PRAGMA foreign_key_check;");
    expect(fkErrors).toHaveLength(0);

    // Verify historical check data stayed intact
    const checks = await db.select<{ check_number: string; amount_cents: number; amount_words: string; category: string }[]>(
      `SELECT check_number, amount_cents, amount_words, category FROM checks WHERE check_number = '1001'`
    );
    expect(checks[0]).toEqual({
      check_number: "1001",
      amount_cents: 125000,
      amount_words: "One Thousand Two Hundred Fifty and 00/100",
      category: "",
    });

    // Verify migration 0006 backfilled employee_rate_history
    const history = await listEmployeeRateHistory(db, empId);
    expect(history).toHaveLength(1);
    expect(history[0].hourly_rate_cents).toBe(3000);
    expect(history[0].effective_date).toBe("2026-01-02");
    expect(history[0].reason).toBe("Initial rate");

    // Verify historical payroll check render data & as-of YTD
    const renderData = await getPayrollCheckRenderData(db, paycheckId);
    expect(renderData?.computed.grossCents).toBe(240000);
    expect(renderData?.computed.netCents).toBe(180000);
    const asOfYtd = await getEmployeeYtdSummaryAsOf(db, empId, 2026, "2026-01-23", paycheckId);
    expect(asOfYtd.deductionsByCode?.["STATE_TAX"]).toBe(11880);

    // Verify annual summary maps renamed "IL State Tax" via STATE_TAX code
    const annual = await getEmployeeAnnualSummaryReport(db, profileId, 2026);
    expect(annual).toHaveLength(1);
    expect(annual[0].federal_tax_cents).toBe(20000);
    expect(annual[0].state_tax_cents).toBe(11880);
    expect(annual[0].other_deductions_cents).toBe(28120);

    // Verify quarterly tax summary excludes non-tax pre-tax 401k deduction
    const q1 = await getQuarterlyTaxSummaryReport(db, profileId, 2026, "1");
    const taxNames = q1.taxes.map((t) => t.tax_name);
    expect(taxNames).toContain("Federal Income Tax");
    expect(taxNames).toContain("IL State Tax");
    expect(taxNames).not.toContain("401k");

    // Verify 1099 report works cleanly on upgraded legacy DB (0 rows since flag defaults to 0)
    const nec = await get1099NecSummaryReport(db, profileId, 2026);
    expect(nec).toHaveLength(0);

    // Verify Phase 2 migration 0007 seeded default expense categories and preserved legacy snapshot NULL
    const cats = await listExpenseCategories(db, profileId, true);
    expect(cats.length).toBeGreaterThanOrEqual(14);
    expect(cats.some((c) => c.name === "Rent")).toBe(true);

    const legacySnapRow = await db.select<{ render_snapshot_json: string | null }[]>(
      `SELECT render_snapshot_json FROM checks WHERE check_number = '1001'`
    );
    expect(legacySnapRow[0]?.render_snapshot_json).toBeNull();
    expect(parseCheckRenderSnapshot(legacySnapRow[0]?.render_snapshot_json)).toBeNull();

    // Verify deduction_code snapshot survives deleting the deduction_types row
    await db.execute(`DELETE FROM deduction_types WHERE id = $1`, [Number(stateDed.lastInsertId)]);
    const annualAfterDelete = await getEmployeeAnnualSummaryReport(db, profileId, 2026);
    expect(annualAfterDelete[0].state_tax_cents).toBe(11880);
  });

  it("validates SQLite backups and rejects corrupted or newer-schema files", async () => {
    const SQL = await initSqlJs({ wasmBinary });

    // 1. Valid backup with current migration version
    const validDb = new SQL.Database();
    validDb.run("CREATE TABLE payer_profiles (id INTEGER PRIMARY KEY);");
    validDb.run("CREATE TABLE _sqlx_migrations (version INTEGER PRIMARY KEY);");
    validDb.run(`INSERT INTO _sqlx_migrations (version) VALUES (${LATEST_MIGRATION_VERSION});`);
    const validBytes = validDb.export();
    validDb.close();

    const okRes = await validateBackupSqliteBytes(validBytes, { wasmBinary });
    expect(okRes.ok).toBe(true);
    expect(okRes.schemaVersion).toBe(LATEST_MIGRATION_VERSION);

    // 2. Newer schema version must be rejected
    const newerDb = new SQL.Database();
    newerDb.run("CREATE TABLE payer_profiles (id INTEGER PRIMARY KEY);");
    newerDb.run("CREATE TABLE _sqlx_migrations (version INTEGER PRIMARY KEY);");
    newerDb.run(`INSERT INTO _sqlx_migrations (version) VALUES (${LATEST_MIGRATION_VERSION + 1});`);
    const newerBytes = newerDb.export();
    newerDb.close();

    const newerRes = await validateBackupSqliteBytes(newerBytes, { wasmBinary });
    expect(newerRes.ok).toBe(false);
    expect(newerRes.schemaVersion).toBe(LATEST_MIGRATION_VERSION + 1);
    expect(newerRes.error).toContain("newer version");

    // 3. Random non-SQLite bytes must be rejected
    const badRes = await validateBackupSqliteBytes(new Uint8Array([1, 2, 3, 4, 5]), {
      wasmBinary,
    });
    expect(badRes.ok).toBe(false);
    expect(badRes.error).toContain("not a valid SQLite database");

    // 4. Valid SQLite file missing core app tables must be rejected
    const foreignDb = new SQL.Database();
    foreignDb.run("CREATE TABLE unrelated (id INTEGER PRIMARY KEY);");
    const foreignBytes = foreignDb.export();
    foreignDb.close();

    const foreignRes = await validateBackupSqliteBytes(foreignBytes, { wasmBinary });
    expect(foreignRes.ok).toBe(false);
    expect(foreignRes.error).toContain("payer_profiles");
  });
});
