import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseChecksCsv } from "./csvImport";

describe("parseChecksCsv", () => {
  it("handles quoted commas, escaped quotes, and M/D/YYYY dates", () => {
    const csv = [
      "check_number,check_date,payee_name,amount,memo",
      '101,5/4/2026,"Acme, ""North"" LLC","$1,250.50","Rent, Unit 4"',
      "102,2026-05-05,City Electric Co,84.73,Electric bill",
    ].join("\r\n");

    const result = parseChecksCsv(csv);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toEqual({
      rowNumber: 2,
      checkNumber: "101",
      checkDate: "2026-05-04",
      payeeName: 'Acme, "North" LLC',
      amountCents: 125050,
      memo: "Rent, Unit 4",
    });
    expect(result.rows[1].checkDate).toBe("2026-05-05");
    expect(result.totalCents).toBe(125050 + 8473);
    expect(result.maxNumericCheckNumber).toBe(102);
  });

  it("reports missing headers and invalid rows clearly", () => {
    expect(parseChecksCsv("a,b,c\n1,2,3").errors[0]).toContain(
      "Missing required column"
    );

    const bad = [
      "check_number,check_date,payee_name,amount,memo",
      "101,not-a-date,Alice,10.00,Test",
      "102,2026-05-05,Bob,bad-amt,Test",
    ].join("\n");
    const res = parseChecksCsv(bad);
    expect(res.rows).toHaveLength(0);
    expect(res.errors).toHaveLength(2);
  });

  it("parses the sample-checks.csv fixture cleanly with exact grand total", () => {
    const csvText = readFileSync(
      resolve(process.cwd(), "src/test-fixtures/sample-checks.csv"),
      "utf-8"
    );
    const result = parseChecksCsv(csvText);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(60);
    expect(result.totalCents).toBe(13239116); // $132,391.16
    expect(result.maxNumericCheckNumber).toBe(2060);
    expect(result.uniquePayees.length).toBeGreaterThan(20);
  });
});
