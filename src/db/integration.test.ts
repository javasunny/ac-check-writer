import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { computePaycheck } from "../payroll/computePaycheck";
import { parseChecksCsv } from "../utils/csvImport";
import { createMemorySqliteDb } from "./browserSqlite";
import {
  createExpenseCategory,
  listExpenseCategories,
  renameExpenseCategory,
  toggleExpenseCategoryActive,
} from "./categories";
import {
  createRegularCheck,
  findDuplicateCheckNumbers,
  hasDuplicateCheckNumber,
} from "./checks";
import { importChecksFromCsvRows } from "./csvImportDb";
import {
  createEmployee,
  deleteEmployeeRateHistory,
  listEmployeeRateHistory,
  saveYtdOpeningBalance,
  updateEmployee,
  updateEmployeeRateHistory,
} from "./employees";
import { ALL_MIGRATIONS_SQL, MIGRATIONS } from "./migrations";
import { createPayee, listPayees } from "./payees";
import {
  deletePayrollDraft,
  finalizePayRun,
  getEmployeeYtdSummary,
  getLastEmployeeHoursMap,
  getPayrollCheckRenderData,
  getPayRunDetails,
  listPaycheckTimecards,
  loadPayrollDraft,
  savePayrollDraft,
} from "./payroll";
import {
  listDeductionTypes,
  listEarningTypes,
  toggleDeductionTypeActive,
  updateDeductionTypeDefaultRate,
} from "./payrollTemplates";
import {
  createBankAccount,
  createPayerProfile,
  deleteBankAccount,
  listBankAccounts,
  setDefaultBankAccount,
} from "./profiles";
import {
  listChecks,
  setCheckCleared,
  setChecksClearedBatch,
  updateCheckMetadata,
  voidCheck,
} from "./register";
import {
  get1099NecSummaryReport,
  getCpaMonthlySummaryReport,
  getQuarterlyTaxSummaryReport,
} from "./reports";
import { buildCheckRenderSnapshot, parseCheckRenderSnapshot } from "./snapshots";

const backfillRateHistorySql =
  MIGRATIONS.find((m) => m.fileName.includes("backfill_employee_rate_history"))?.sql ?? "";
const initialSql = ALL_MIGRATIONS_SQL;
const wasmBuf = readFileSync(
  resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm")
);
const wasmBinary = wasmBuf.buffer.slice(
  wasmBuf.byteOffset,
  wasmBuf.byteOffset + wasmBuf.byteLength
);

describe("end-to-end SQLite integration", () => {
  it("runs full payroll + void YTD rollback + sample CSV import workflow", async () => {
    const db = await createMemorySqliteDb({ initialSql, wasmBinary });

    // 1. Create company profile (auto-creates bank account & system templates)
    const profileId = await createPayerProfile(
      db,
      {
        type: "company",
        name: "ACME Logistics LLC",
        address_line1: "123 Example St",
        address_line2: "",
        city: "Springfield",
        state: "IL",
        zip: "62701",
        phone: "217-555-0100",
        default_layout: "check-top",
        offset_x_pt: 0,
        offset_y_pt: 0,
        signature_path: null,
      },
      {
        bank_name: "First National Bank",
        bank_address: "Chicago, IL",
        routing_number: "021000021",
        account_number: "1234567890",
        next_check_number: 1001,
      }
    );

    const banks = await listBankAccounts(db, profileId);
    expect(banks).toHaveLength(1);
    const bankId = banks[0].id;

    const earnTypes = await listEarningTypes(db, profileId);
    const dedTypes = await listDeductionTypes(db, profileId);
    expect(earnTypes).toHaveLength(2);
    expect(dedTypes).toHaveLength(7);

    const regularId = earnTypes.find((e) => e.code === "REGULAR")!.id;
    const otId = earnTypes.find((e) => e.code === "OVERTIME")!.id;
    const fedId = dedTypes.find((d) => d.code === "FED_TAX")!.id;
    const ssId = dedTypes.find((d) => d.code === "SS_TAX")!.id;
    const medId = dedTypes.find((d) => d.code === "MEDICARE")!.id;

    // 2. Create employee + opening YTD balance
    const empBase = {
      first_name: "Alice",
      last_name: "Smith",
      address_line1: "123 Main St",
      address_line2: "",
      city: "Chicago",
      state: "IL",
      zip: "60601",
      ssn: "123-45-6789",
      pay_frequency: "biweekly" as const,
      pay_type: "hourly" as const,
      hourly_rate_cents: 2500,
      annual_salary_cents: 0,
      overtime_multiplier_bp: 15000,
      is_active: 1 as const,
    };
    const empId = await createEmployee(db, profileId, empBase, {
      effectiveDate: "2026-01-01",
      reason: "Hire rate",
    });

    const hist1 = await listEmployeeRateHistory(db, empId);
    expect(hist1).toHaveLength(1);
    expect(hist1[0].hourly_rate_cents).toBe(2500);
    expect(hist1[0].reason).toBe("Hire rate");

    // Non-wage update should not add a duplicate rate history row
    await updateEmployee(db, empId, { ...empBase, address_line1: "456 Oak Ave" });
    expect(await listEmployeeRateHistory(db, empId)).toHaveLength(1);

    // Wage update adds a new history row
    await updateEmployee(
      db,
      empId,
      { ...empBase, address_line1: "456 Oak Ave", hourly_rate_cents: 2800 },
      { effectiveDate: "2026-06-01", reason: "Annual raise" }
    );
    const hist2 = await listEmployeeRateHistory(db, empId);
    expect(hist2).toHaveLength(2);
    expect(hist2[0].hourly_rate_cents).toBe(2800);
    expect(hist2[0].effective_date).toBe("2026-06-01");
    expect(hist2[0].reason).toBe("Annual raise");

    await saveYtdOpeningBalance(db, {
      employee_id: empId,
      tax_year: 2026,
      item_kind: "earning",
      item_type_id: regularId,
      amount_cents: 500000, // $5,000 opening gross
    });
    await saveYtdOpeningBalance(db, {
      employee_id: empId,
      tax_year: 2026,
      item_kind: "deduction",
      item_type_id: fedId,
      amount_cents: 50000, // $500 opening fed tax
    });

    // 3. Finalize payroll run
    const computed = computePaycheck({
      payType: "hourly",
      payFrequency: "biweekly",
      hourlyRateCents: 2500,
      annualSalaryCents: 0,
      overtimeMultiplierBp: 15000,
      regularHoursHundredths: 8000, // $2,000
      overtimeHoursHundredths: 400, // $150
      regularEarningTypeId: regularId,
      overtimeEarningTypeId: otId,
      extraEarnings: [],
      deductions: [
        { deductionTypeId: fedId, label: "Federal Income Tax", calcMode: "fixed", fixedAmountCents: 20000, rateBp: 0 },
        { deductionTypeId: ssId, label: "Social Security", calcMode: "percent", fixedAmountCents: 0, rateBp: 620 },
        { deductionTypeId: medId, label: "Medicare", calcMode: "percent", fixedAmountCents: 0, rateBp: 145 },
      ],
    });

    const runRes = await finalizePayRun(db, {
      payerProfileId: profileId,
      bankAccountId: bankId,
      periodStart: "2026-12-13",
      periodEnd: "2026-12-26",
      payDate: "2026-12-30",
      layoutKey: "check-top",
      printMode: "blank",
      items: [
        {
          employeeId: empId,
          employeeName: "Alice Smith",
          checkNumber: "1001",
          memo: "Biweekly payroll",
          computed,
        },
      ],
    });

    const checkId = runRes.paychecks[0].checkId;
    const paycheckId = runRes.paychecks[0].paycheckId;
    const ytdAfterPay = await getEmployeeYtdSummary(db, empId, 2026);
    expect(ytdAfterPay.grossCents).toBe(500000 + 215000);
    expect(ytdAfterPay.deductionsByLabel["Federal Income Tax"]).toBe(50000 + 20000);

    // Verify historical payroll check render data for Register stub reprinting
    const renderData = await getPayrollCheckRenderData(db, paycheckId);
    expect(renderData).not.toBeNull();
    expect(renderData?.employeeName).toBe("Alice Smith");
    expect(renderData?.checkNumber).toBe("1001");
    expect(renderData?.computed.earnings).toHaveLength(2);
    expect(renderData?.computed.deductions).toHaveLength(3);
    expect(renderData?.ytd.grossCents).toBe(500000 + 215000);
    expect(renderData?.ytd.deductionsByLabel["Federal Income Tax"]).toBe(50000 + 20000);

    const q4BeforeVoid = await getQuarterlyTaxSummaryReport(db, profileId, 2026, "4");
    expect(q4BeforeVoid.gross_cents).toBe(215000);
    expect(q4BeforeVoid.paycheck_count).toBe(1);

    // 4. Mark cleared then void payroll check -> verify YTD & Q4 roll back
    await setCheckCleared(db, checkId, true);
    const clearedRow = (await listChecks(db, { payerProfileId: profileId }))[0];
    expect(clearedRow.status).toBe("cleared");

    await voidCheck(db, { checkId, reason: "Printer jam" });

    const ytdAfterVoid = await getEmployeeYtdSummary(db, empId, 2026);
    expect(ytdAfterVoid.grossCents).toBe(500000);
    expect(ytdAfterVoid.deductionsByLabel["Federal Income Tax"]).toBe(50000);

    const q4AfterVoid = await getQuarterlyTaxSummaryReport(db, profileId, 2026, "4");
    expect(q4AfterVoid.gross_cents).toBe(0);
    expect(q4AfterVoid.paycheck_count).toBe(0);

    // 5. Import synthetic sample-checks.csv fixture (60 rows, $132,391.16)
    const csvText = readFileSync(
      resolve(process.cwd(), "src/test-fixtures/sample-checks.csv"),
      "utf-8"
    );
    const parsed = parseChecksCsv(csvText);
    const import1 = await importChecksFromCsvRows(db, {
      payerProfileId: profileId,
      bankAccountId: bankId,
      layoutKey: "check-top",
      rows: parsed.rows,
      skipDuplicates: true,
      extractPayees: true,
      updateNextCheckNumber: true,
    });
    expect(import1.importedCount).toBe(60);
    expect(import1.skippedDuplicateCount).toBe(0);
    expect(import1.addedPayeesCount).toBeGreaterThan(20);
    expect(import1.updatedNextCheckNumber).toBe(2061);

    // Duplicate re-import skips all 60
    const import2 = await importChecksFromCsvRows(db, {
      payerProfileId: profileId,
      bankAccountId: bankId,
      layoutKey: "check-top",
      rows: parsed.rows,
      skipDuplicates: true,
      extractPayees: true,
      updateNextCheckNumber: true,
    });
    expect(import2.importedCount).toBe(0);
    expect(import2.skippedDuplicateCount).toBe(60);

    const payees = await listPayees(db, profileId);
    expect(payees.length).toBe(import1.addedPayeesCount);

    // 6. Verify 1099-NEC contractor tracking + expense category + batch Mark Cleared
    const contractorId = await createPayee(db, profileId, {
      name: "Bob Contractor LLC",
      address_line1: "500 Oak St",
      address_line2: "",
      city: "Chicago",
      state: "IL",
      zip: "60602",
      default_memo: "Consulting",
      tax_id: "12-3456789",
      is_1099_eligible: 1,
      default_category: "Contractor / Subcontractor",
    });
    const c1 = await createRegularCheck(db, {
      payer_profile_id: profileId,
      bank_account_id: bankId,
      check_number: "4001",
      check_date: "2026-08-15",
      payee_name: "Bob Contractor LLC",
      payee_id: contractorId,
      amount_cents: 40000,
      memo: "Phase 1",
      category: "Contractor / Subcontractor",
      print_mode: "blank",
      layout_key: "check-top",
    });
    const c2 = await createRegularCheck(db, {
      payer_profile_id: profileId,
      bank_account_id: bankId,
      check_number: "4002",
      check_date: "2026-09-15",
      payee_name: "Bob Contractor LLC",
      payee_id: contractorId,
      amount_cents: 35000,
      memo: "Phase 2",
      category: "Contractor / Subcontractor",
      print_mode: "blank",
      layout_key: "check-top",
    });

    const clearedCount = await setChecksClearedBatch(db, [c1, c2], true);
    expect(clearedCount).toBe(2);

    const necRows = await get1099NecSummaryReport(db, profileId, 2026);
    expect(necRows).toHaveLength(1);
    expect(necRows[0].payee_name).toBe("Bob Contractor LLC");
    expect(necRows[0].tax_id).toBe("12-3456789");
    expect(necRows[0].total_cents).toBe(75000);
    expect(necRows[0].meets_threshold).toBe(true);
  });

  it("persists timecards, copies last hours, and builds CPA monthly summary", async () => {
    const db = await createMemorySqliteDb({ initialSql, wasmBinary });
    const profileId = await createPayerProfile(
      db,
      {
        type: "company",
        name: "AC Group Test",
        address_line1: "1 Main St",
        address_line2: "",
        city: "Chicago",
        state: "IL",
        zip: "60601",
        phone: "",
        default_layout: "check-top",
        offset_x_pt: 0,
        offset_y_pt: 0,
        signature_path: null,
        logo_path: null,
        void_after_days: 180,
      },
      {
        bank_name: "Chase",
        bank_address: "",
        routing_number: "021000021",
        fractional_number: "",
        account_number: "12345678",
        next_check_number: 5001,
      }
    );

    const banks = await listBankAccounts(db, profileId);
    const earns = await listEarningTypes(db, profileId);
    const deds = await listDeductionTypes(db, profileId);
    const regId = earns.find((e) => e.code === "REGULAR")!.id;
    const otId = earns.find((e) => e.code === "OVERTIME")!.id;
    const ssId = deds.find((d) => d.code === "SS_TAX")!.id;
    const medId = deds.find((d) => d.code === "MEDICARE")!.id;
    const stateId = deds.find((d) => d.code === "STATE_TAX")!.id;

    const empId = await createEmployee(db, profileId, {
      first_name: "Fany",
      last_name: "Espinosa",
      address_line1: "",
      address_line2: "",
      city: "Chicago",
      state: "IL",
      zip: "60601",
      ssn: "111-11-1111",
      pay_frequency: "weekly",
      pay_type: "hourly",
      hourly_rate_cents: 1800,
      annual_salary_cents: 0,
      overtime_multiplier_bp: 15000,
      is_active: 1,
    });

    const mkComputed = (regH: number, otH: number) =>
      computePaycheck({
        payType: "hourly",
        payFrequency: "weekly",
        hourlyRateCents: 1800,
        annualSalaryCents: 0,
        overtimeMultiplierBp: 15000,
        regularHoursHundredths: regH,
        overtimeHoursHundredths: otH,
        regularEarningTypeId: regId,
        overtimeEarningTypeId: otId,
        extraEarnings: [],
        deductions: [
          { deductionTypeId: ssId, label: "Social Security", calcMode: "percent", fixedAmountCents: 0, rateBp: 620 },
          { deductionTypeId: medId, label: "Medicare", calcMode: "percent", fixedAmountCents: 0, rateBp: 145 },
          { deductionTypeId: stateId, label: "State Tax", calcMode: "percent", fixedAmountCents: 0, rateBp: 495 },
        ],
      });

    const run1 = await finalizePayRun(db, {
      payerProfileId: profileId,
      bankAccountId: banks[0].id,
      periodStart: "2026-08-02",
      periodEnd: "2026-08-08",
      payDate: "2026-08-14",
      layoutKey: "check-top",
      printMode: "blank",
      items: [
        {
          employeeId: empId,
          employeeName: "Fany Espinosa",
          checkNumber: "5001",
          memo: "",
          computed: mkComputed(2800, 0),
          timecards: [
            {
              work_date: "2026-08-03",
              time_in: "8:00 AM",
              time_out: "3:30 PM",
              deduct_lunch: 1,
              lunch_minutes: 30,
              worked_minutes: 420,
              notes: "",
            },
          ],
        },
      ],
    });

    const savedTcs = await listPaycheckTimecards(db, run1.paychecks[0].paycheckId);
    expect(savedTcs).toHaveLength(1);
    expect(savedTcs[0].worked_minutes).toBe(420);
    expect(savedTcs[0].deduct_lunch).toBe(1);

    const run2 = await finalizePayRun(db, {
      payerProfileId: profileId,
      bankAccountId: banks[0].id,
      periodStart: "2026-08-09",
      periodEnd: "2026-08-15",
      payDate: "2026-08-21",
      layoutKey: "check-top",
      printMode: "blank",
      items: [
        {
          employeeId: empId,
          employeeName: "Fany Espinosa",
          checkNumber: "5002",
          memo: "",
          computed: mkComputed(2500, 100),
        },
      ],
    });

    // Add a voided paycheck in August to confirm CPA summary excludes it
    const runVoid = await finalizePayRun(db, {
      payerProfileId: profileId,
      bankAccountId: banks[0].id,
      periodStart: "2026-08-16",
      periodEnd: "2026-08-22",
      payDate: "2026-08-28",
      layoutKey: "check-top",
      printMode: "blank",
      items: [
        {
          employeeId: empId,
          employeeName: "Fany Espinosa",
          checkNumber: "5003",
          memo: "",
          computed: mkComputed(2000, 0),
        },
      ],
    });
    await voidCheck(db, {
      checkId: runVoid.paychecks[0].checkId,
      reason: "duplicate",
    });

    const lastHours = await getLastEmployeeHoursMap(db, profileId);
    expect(lastHours[empId]).toEqual({
      regularHoursHundredths: 2500,
      overtimeHoursHundredths: 100,
    });
    expect(run2.paychecks).toHaveLength(1);

    const cpa = await getCpaMonthlySummaryReport(db, profileId, 2026, 8);
    expect(cpa.rows).toHaveLength(1);
    const row = cpa.rows[0];
    expect(row.employee_name).toBe("Fany Espinosa");
    expect(row.paycheck_count).toBe(2);
    expect(row.total_hours_hundredths).toBe(5400); // 28 + 25 + 1
    // Gross: 28*$18 = $504.00 (50400) + 25*$18 + 1*$27 = $477.00 (47700) = $981.00 (98100)
    expect(row.gross_cents).toBe(98100);
    // Combined FICA (SS + Medicare)
    const expectedFica =
      mkComputed(2800, 0).deductions.slice(0, 2).reduce((s, d) => s + d.amountCents, 0) +
      mkComputed(2500, 100).deductions.slice(0, 2).reduce((s, d) => s + d.amountCents, 0);
    expect(row.fica_cents).toBe(expectedFica);
    expect(cpa.totals.gross_cents).toBe(98100);
    expect(cpa.totals.paycheck_count).toBe(2);

    // Verify system deduction templates allow editing default rate & hiding
    await updateDeductionTypeDefaultRate(db, stateId, 495);
    const localDed = deds.find((d) => d.code === "LOCAL_TAX")!;
    const k401Ded = deds.find((d) => d.code === "401K")!;
    await toggleDeductionTypeActive(db, localDed.id, false);
    await toggleDeductionTypeActive(db, k401Ded.id, false);

    const activeDeds = await listDeductionTypes(db, profileId, false);
    expect(activeDeds.find((d) => d.id === stateId)?.default_rate_bp).toBe(495);
    expect(activeDeds.find((d) => d.id === localDed.id)).toBeUndefined();
    expect(activeDeds.find((d) => d.id === k401Ded.id)).toBeUndefined();

    const allDeds = await listDeductionTypes(db, profileId, true);
    expect(allDeds.find((d) => d.id === localDed.id)?.is_active).toBe(0);
    expect(allDeds.find((d) => d.id === k401Ded.id)?.is_active).toBe(0);
  });

  it("backfills legacy employee rate history and supports editing/deleting entries", async () => {
    const db = await createMemorySqliteDb({ initialSql, wasmBinary });

    const profileId = await createPayerProfile(
      db,
      {
        type: "company",
        name: "Backfill Test LLC",
        address_line1: "100 Main St",
        address_line2: "",
        city: "Springfield",
        state: "IL",
        zip: "62701",
        phone: "217-555-0199",
        default_layout: "check-top",
        offset_x_pt: 0,
        offset_y_pt: 0,
        signature_path: null,
      },
      {
        bank_name: "Test Bank",
        bank_address: "Chicago, IL",
        routing_number: "021000021",
        account_number: "9876543210",
        next_check_number: 2001,
      }
    );

    // 1. Legacy employee inserted directly without any rate history rows
    const legacyInsert = await db.execute(
      `INSERT INTO employees (
        payer_profile_id, first_name, last_name, pay_frequency, pay_type,
        hourly_rate_cents, annual_salary_cents, overtime_multiplier_bp, is_active, created_at
      ) VALUES ($1, 'Legacy', 'Worker', 'weekly', 'hourly', 1800, 0, 15000, 1, '2026-03-15 10:00:00')`,
      [profileId]
    );
    const legacyEmpId = Number(legacyInsert.lastInsertId);
    expect(await listEmployeeRateHistory(db, legacyEmpId)).toHaveLength(0);

    // Updating wage should backfill the prior $18.00 rate BEFORE logging $18.50
    await updateEmployee(
      db,
      legacyEmpId,
      {
        first_name: "Legacy",
        last_name: "Worker",
        address_line1: "",
        address_line2: "",
        city: "",
        state: "",
        zip: "",
        ssn: "",
        pay_frequency: "weekly",
        pay_type: "hourly",
        hourly_rate_cents: 1850,
        annual_salary_cents: 0,
        overtime_multiplier_bp: 15000,
        is_active: 1,
      },
      { effectiveDate: "2026-09-01", reason: "Merit raise" }
    );

    const legacyHist = await listEmployeeRateHistory(db, legacyEmpId);
    expect(legacyHist).toHaveLength(2);
    expect(legacyHist[0].hourly_rate_cents).toBe(1850);
    expect(legacyHist[0].effective_date).toBe("2026-09-01");
    expect(legacyHist[0].reason).toBe("Merit raise");
    expect(legacyHist[1].hourly_rate_cents).toBe(1800);
    expect(legacyHist[1].effective_date).toBe("2026-03-15");
    expect(legacyHist[1].reason).toBe("Initial rate");

    // 2. Migration 0006 backfills only employees with 0 history rows (no duplicates)
    const legacyMigInsert = await db.execute(
      `INSERT INTO employees (
        payer_profile_id, first_name, last_name, pay_frequency, pay_type,
        hourly_rate_cents, annual_salary_cents, overtime_multiplier_bp, is_active, created_at
      ) VALUES ($1, 'Unmigrated', 'Employee', 'biweekly', 'hourly', 2200, 0, 15000, 1, '2026-02-01 08:30:00')`,
      [profileId]
    );
    const unmigratedEmpId = Number(legacyMigInsert.lastInsertId);

    const normalEmpId = await createEmployee(
      db,
      profileId,
      {
        first_name: "Normal",
        last_name: "Employee",
        address_line1: "",
        address_line2: "",
        city: "",
        state: "",
        zip: "",
        ssn: "",
        pay_frequency: "biweekly",
        pay_type: "hourly",
        hourly_rate_cents: 2400,
        annual_salary_cents: 0,
        overtime_multiplier_bp: 15000,
        is_active: 1,
      },
      { effectiveDate: "2026-04-01", reason: "Offer letter" }
    );

    await db.execute(backfillRateHistorySql);
    await db.execute(backfillRateHistorySql); // idempotent re-run

    const unmigratedHist = await listEmployeeRateHistory(db, unmigratedEmpId);
    expect(unmigratedHist).toHaveLength(1);
    expect(unmigratedHist[0].hourly_rate_cents).toBe(2200);
    expect(unmigratedHist[0].effective_date).toBe("2026-02-01");
    expect(unmigratedHist[0].reason).toBe("Initial rate");

    const normalHist = await listEmployeeRateHistory(db, normalEmpId);
    expect(normalHist).toHaveLength(1);
    expect(normalHist[0].reason).toBe("Offer letter");
    expect(await listEmployeeRateHistory(db, legacyEmpId)).toHaveLength(2);

    // 3. Editing effective date and reason on a history entry
    const targetRowId = legacyHist[0].id;
    await updateEmployeeRateHistory(db, targetRowId, {
      effective_date: "2026-09-05",
      reason: "  COLA adjustment  ",
    });
    const afterEdit = await listEmployeeRateHistory(db, legacyEmpId);
    const edited = afterEdit.find((r) => r.id === targetRowId)!;
    expect(edited.effective_date).toBe("2026-09-05");
    expect(edited.reason).toBe("COLA adjustment");

    // 4. Deleting a history entry
    await deleteEmployeeRateHistory(db, legacyHist[1].id);
    const afterDelete = await listEmployeeRateHistory(db, legacyEmpId);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0].id).toBe(targetRowId);
  });

  it("clones paycheck_timecards on void+reprint and scopes duplicate check numbers by bank account", async () => {
    const db = await createMemorySqliteDb({ initialSql, wasmBinary });

    const profileId = await createPayerProfile(
      db,
      {
        type: "company",
        name: "Multi Bank Co",
        address_line1: "100 Commerce Blvd",
        address_line2: "",
        city: "Austin",
        state: "TX",
        zip: "78701",
        phone: "512-555-0100",
        default_layout: "check-top",
        offset_x_pt: 0,
        offset_y_pt: 0,
        signature_path: null,
      },
      {
        bank_name: "Operating Bank",
        bank_address: "Austin, TX",
        routing_number: "021000021",
        account_number: "1111222233",
        next_check_number: 1001,
      }
    );
    const bank2Id = await createBankAccount(db, profileId, {
      bank_name: "Payroll Bank",
      bank_address: "Austin, TX",
      routing_number: "021000021",
      account_number: "4444555566",
      next_check_number: 1001,
    });
    const banks = await listBankAccounts(db, profileId);
    const bank1Id = banks.find((b) => b.id !== bank2Id)!.id;

    // Regular check #1001 on bank 1 should NOT flag bank 2
    await createRegularCheck(db, {
      payer_profile_id: profileId,
      bank_account_id: bank1Id,
      check_number: "1001",
      check_date: "2026-10-01",
      payee_name: "Vendor One",
      payee_id: null,
      amount_cents: 12500,
      memo: "Supplies",
      print_mode: "blank",
      layout_key: "check-top",
    });
    expect(await hasDuplicateCheckNumber(db, bank1Id, "1001")).toBe(true);
    expect(await hasDuplicateCheckNumber(db, bank2Id, "1001")).toBe(false);
    expect(await findDuplicateCheckNumbers(db, bank1Id, ["1001", "1002"])).toEqual(["1001"]);
    expect(await findDuplicateCheckNumbers(db, bank2Id, ["1001", "1002"])).toEqual([]);

    // Finalize payroll check #1001 on bank 2 with timecard rows, then void & reprint as #1002
    const earns = await listEarningTypes(db, profileId);
    const regId = earns.find((e) => e.code === "REGULAR")!.id;
    const otId = earns.find((e) => e.code === "OVERTIME")!.id;
    const empId = await createEmployee(db, profileId, {
      first_name: "Taylor",
      last_name: "Reed",
      address_line1: "",
      address_line2: "",
      city: "Austin",
      state: "TX",
      zip: "78701",
      ssn: "123-45-6789",
      pay_frequency: "weekly",
      pay_type: "hourly",
      hourly_rate_cents: 2000,
      annual_salary_cents: 0,
      overtime_multiplier_bp: 15000,
      is_active: 1,
    });
    const computed = computePaycheck({
      payType: "hourly",
      payFrequency: "weekly",
      hourlyRateCents: 2000,
      annualSalaryCents: 0,
      overtimeMultiplierBp: 15000,
      regularHoursHundredths: 800,
      overtimeHoursHundredths: 0,
      regularEarningTypeId: regId,
      overtimeEarningTypeId: otId,
      extraEarnings: [],
      deductions: [],
    });

    const runRes = await finalizePayRun(db, {
      payerProfileId: profileId,
      bankAccountId: bank2Id,
      periodStart: "2026-10-04",
      periodEnd: "2026-10-10",
      payDate: "2026-10-16",
      layoutKey: "check-top",
      printMode: "blank",
      items: [
        {
          employeeId: empId,
          employeeName: "Taylor Reed",
          checkNumber: "1001",
          memo: "Weekly pay",
          computed,
          timecards: [
            {
              work_date: "2026-10-05",
              time_in: "8:00 AM",
              time_out: "4:30 PM",
              deduct_lunch: 1,
              lunch_minutes: 30,
              worked_minutes: 480,
              notes: "Front desk",
            },
          ],
        },
      ],
    });

    const voidRes = await voidCheck(db, {
      checkId: runRes.paychecks[0].checkId,
      reason: "Misprint",
      reprintWithCheckNumber: "1002",
    });
    expect(voidRes.reprintedPaycheckId).not.toBeNull();

    const clonedTimecards = await listPaycheckTimecards(db, voidRes.reprintedPaycheckId!);
    expect(clonedTimecards).toHaveLength(1);
    expect(clonedTimecards[0].work_date).toBe("2026-10-05");
    expect(clonedTimecards[0].worked_minutes).toBe(480);
    expect(clonedTimecards[0].notes).toBe("Front desk");
  });

  it("supports Phase 2 custom categories, multi-bank guards, snapshots, drafts, pay run details, and metadata edits", async () => {
    const db = await createMemorySqliteDb({ initialSql, wasmBinary });

    const profileId = await createPayerProfile(
      db,
      {
        type: "company",
        name: "Phase Two LLC",
        ein: "12-3456789",
        address_line1: "200 Main St",
        address_line2: "",
        city: "Chicago",
        state: "IL",
        zip: "60601",
        phone: "312-555-0199",
        default_layout: "check-top",
        offset_x_pt: 0,
        offset_y_pt: 0,
        signature_path: null,
      },
      {
        bank_name: "Primary Bank",
        bank_address: "Chicago, IL",
        routing_number: "021000021",
        account_number: "1000200030",
        next_check_number: 1001,
      }
    );

    const banks0 = await listBankAccounts(db, profileId);
    const primaryBank = banks0[0];
    const secondaryBankId = await createBankAccount(db, profileId, {
      bank_name: "Secondary Bank",
      bank_address: "Chicago, IL",
      routing_number: "021000021",
      account_number: "4000500060",
      next_check_number: 5001,
    });
    const unusedBankId = await createBankAccount(db, profileId, {
      bank_name: "Unused Bank",
      bank_address: "",
      routing_number: "021000021",
      account_number: "7000800090",
      next_check_number: 9001,
    });

    await setDefaultBankAccount(db, profileId, secondaryBankId);
    expect((await listBankAccounts(db, profileId))[0].id).toBe(secondaryBankId);

    // Custom expense category lifecycle: create -> assign -> rename (cascading) -> archive
    const fuelCatId = await createExpenseCategory(db, profileId, "Fuel");
    const profileRow = (await db.select<{ ein: string; type: "company"; name: string; address_line1: string; address_line2: string; city: string; state: string; zip: string; phone: string; void_after_days: number }[]>(
      `SELECT ein, type, name, address_line1, address_line2, city, state, zip, phone, void_after_days FROM payer_profiles WHERE id = $1`,
      [profileId]
    ))[0];
    expect(profileRow.ein).toBe("12-3456789");

    const payeeId = await createPayee(db, profileId, {
      name: "Fleet Station",
      address_line1: "1 Gas Way",
      address_line2: "",
      city: "Chicago",
      state: "IL",
      zip: "60602",
      default_memo: "Diesel",
      default_category: "Fuel",
    });

    const snapshotJson = buildCheckRenderSnapshot({
      payer: { ...profileRow, id: profileId, default_layout: "check-top", offset_x_pt: 0, offset_y_pt: 0, signature_path: null, logo_path: null, created_at: "", updated_at: "" },
      bank: primaryBank,
      payeeAddressLines: ["1 Gas Way", "Chicago, IL 60602"],
    });
    const checkId = await createRegularCheck(db, {
      payer_profile_id: profileId,
      bank_account_id: primaryBank.id,
      check_number: "1001",
      check_date: "2026-11-01",
      payee_name: "Fleet Station",
      payee_id: payeeId,
      amount_cents: 15000,
      memo: "Truck fill",
      category: "Fuel",
      print_mode: "blank",
      layout_key: "check-top",
      render_snapshot_json: snapshotJson,
    });

    // Referenced primary bank cannot be deleted; unused bank can
    await expect(deleteBankAccount(db, primaryBank.id)).rejects.toThrow(/existing checks/i);
    await deleteBankAccount(db, unusedBankId);

    // Rename category cascading to check & payee
    await renameExpenseCategory(db, fuelCatId, "Fuel & Fleet", true);
    const updatedCheck = (await listChecks(db, { payerProfileId: profileId, category: "Fuel & Fleet" }))[0];
    expect(updatedCheck.id).toBe(checkId);
    const parsedSnap = parseCheckRenderSnapshot(updatedCheck.render_snapshot_json);
    expect(parsedSnap?.payer.ein).toBe("12-3456789");
    expect(parsedSnap?.payeeAddressLines).toEqual(["1 Gas Way", "Chicago, IL 60602"]);
    expect((await listPayees(db, profileId))[0].default_category).toBe("Fuel & Fleet");

    // Archive hides from active list
    await toggleExpenseCategoryActive(db, fuelCatId, false);
    const activeCats = await listExpenseCategories(db, profileId, false);
    expect(activeCats.some((c) => c.name === "Fuel & Fleet")).toBe(false);

    // Post-issue metadata update without voiding
    await updateCheckMetadata(db, checkId, { category: "Supplies", memo: "Updated memo" });
    const afterMeta = (await listChecks(db, { payerProfileId: profileId, category: "Supplies" }))[0];
    expect(afterMeta.memo).toBe("Updated memo");

    // CSV import with optional category column creates custom category automatically
    const parsedCsv = parseChecksCsv(
      "check_number,check_date,payee_name,amount,memo,category\n1002,2026-11-02,Office Depot,45.50,Paper,Office Ops\n"
    );
    await importChecksFromCsvRows(db, {
      payerProfileId: profileId,
      bankAccountId: primaryBank.id,
      layoutKey: "check-top",
      rows: parsedCsv.rows,
      skipDuplicates: true,
      extractPayees: false,
      updateNextCheckNumber: true,
    });
    const importedCheck = (await listChecks(db, { payerProfileId: profileId, category: "Office Ops" }))[0];
    expect(importedCheck.check_number).toBe("1002");
    expect((await listExpenseCategories(db, profileId, false)).some((c) => c.name === "Office Ops")).toBe(true);

    // Payroll draft save/load/delete + pay run details
    await savePayrollDraft(db, profileId, JSON.stringify({ step: 3 }));
    expect((await loadPayrollDraft(db, profileId))?.draft_json).toContain('"step":3');
    await deletePayrollDraft(db, profileId);
    expect(await loadPayrollDraft(db, profileId)).toBeNull();

    // Void + reprint preserves render_snapshot_json
    const voidRes = await voidCheck(db, {
      checkId,
      reason: "Damaged",
      reprintWithCheckNumber: "1003",
    });
    const reprinted = (await listChecks(db, { payerProfileId: profileId })).find(
      (c) => c.id === voidRes.reprintedCheckId
    )!;
    expect(parseCheckRenderSnapshot(reprinted.render_snapshot_json)?.payer.ein).toBe("12-3456789");

    // Pay run details returns linked paychecks and timecards
    const empId = await createEmployee(db, profileId, {
      first_name: "Sam",
      last_name: "Lee",
      address_line1: "",
      address_line2: "",
      city: "Chicago",
      state: "IL",
      zip: "60601",
      ssn: "123-45-6789",
      pay_frequency: "weekly",
      pay_type: "hourly",
      hourly_rate_cents: 2500,
      annual_salary_cents: 0,
      overtime_multiplier_bp: 15000,
      is_active: 1,
    });
    const earns = await listEarningTypes(db, profileId);
    const runRes = await finalizePayRun(db, {
      payerProfileId: profileId,
      bankAccountId: secondaryBankId,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-07",
      payDate: "2026-11-13",
      layoutKey: "check-top",
      printMode: "blank",
      renderSnapshotJson: snapshotJson,
      items: [
        {
          employeeId: empId,
          employeeName: "Sam Lee",
          checkNumber: "5001",
          memo: "Week 1",
          computed: computePaycheck({
            payType: "hourly",
            payFrequency: "weekly",
            hourlyRateCents: 2500,
            annualSalaryCents: 0,
            overtimeMultiplierBp: 15000,
            regularHoursHundredths: 4000,
            overtimeHoursHundredths: 0,
            regularEarningTypeId: earns.find((e) => e.code === "REGULAR")!.id,
            overtimeEarningTypeId: earns.find((e) => e.code === "OVERTIME")!.id,
            extraEarnings: [],
            deductions: [],
          }),
          timecards: [
            {
              work_date: "2026-11-02",
              time_in: "8:00 AM",
              time_out: "4:30 PM",
              deduct_lunch: 1,
              lunch_minutes: 30,
              worked_minutes: 480,
              notes: "Shift A",
            },
          ],
        },
      ],
    });
    const details = await getPayRunDetails(db, runRes.payRunId);
    expect(details?.paychecks).toHaveLength(1);
    expect(details?.paychecks[0].timecards).toHaveLength(1);
    expect(details?.paychecks[0].renderData?.computed.grossCents).toBe(100000);
  });
});
