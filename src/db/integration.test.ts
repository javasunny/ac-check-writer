import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { computePaycheck } from "../payroll/computePaycheck";
import { parseChecksCsv } from "../utils/csvImport";
import { createMemorySqliteDb } from "./browserSqlite";
import { importChecksFromCsvRows } from "./csvImportDb";
import {
  createEmployee,
  listEmployeeRateHistory,
  saveYtdOpeningBalance,
  updateEmployee,
} from "./employees";
import { listPayees } from "./payees";
import {
  finalizePayRun,
  getEmployeeYtdSummary,
  getPayrollCheckRenderData,
} from "./payroll";
import { listDeductionTypes, listEarningTypes } from "./payrollTemplates";
import { createPayerProfile, listBankAccounts } from "./profiles";
import { listChecks, setCheckCleared, voidCheck } from "./register";
import { getQuarterlyTaxSummaryReport } from "./reports";

const initialSql = [
  readFileSync(
    resolve(process.cwd(), "src-tauri/migrations/0001_initial.sql"),
    "utf-8"
  ),
  readFileSync(
    resolve(process.cwd(), "src-tauri/migrations/0002_employee_rate_history.sql"),
    "utf-8"
  ),
  readFileSync(
    resolve(process.cwd(), "src-tauri/migrations/0003_check_pro_fields.sql"),
    "utf-8"
  ),
].join("\n");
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
  });
});
