import { describe, expect, it } from "vitest";
import { buildCpaMonthlySheetXml, buildCpaMonthlyXlsx } from "./xlsxExport";

describe("xlsxExport", () => {
  const sample = {
    companyName: "AC GROUP USA INC",
    year: 2026,
    month: 8,
    rows: [
      {
        employeeName: "Fany Espinosa",
        paycheckCount: 4,
        totalHoursHundredths: 10940,
        grossCents: 196920,
        ficaCents: 15064,
        stateTaxCents: 9748,
        netCents: 172108,
      },
      {
        employeeName: "Uriel Ramirez",
        paycheckCount: 4,
        totalHoursHundredths: 10000,
        grossCents: 200000,
        ficaCents: 15300,
        stateTaxCents: 9900,
        netCents: 174800,
      },
    ],
  };

  it("builds valid worksheet XML with headers, employee rows, and SUM formulas", () => {
    const xml = buildCpaMonthlySheetXml(sample);
    expect(xml).toContain("AC GROUP USA INC — CPA Monthly Payroll Summary");
    expect(xml).toContain("FICA (7.65%)");
    expect(xml).toContain("State Withholding");
    expect(xml).not.toContain("4.95%");
    expect(xml).not.toContain("Other Deductions");
    expect(xml).toContain('ref="A1:G1"');
    expect(xml).toContain("Fany Espinosa");
    expect(xml).toContain("Uriel Ramirez");
    expect(xml).toContain("SUM(D5:D6)");
    expect(xml).toContain("3969.2");
  });

  it("includes Other Deductions column and dynamic state label when present", () => {
    const xml = buildCpaMonthlySheetXml({
      ...sample,
      stateColumnLabel: "CA Withholding (6.00%)",
      rows: [
        {
          ...sample.rows[0],
          otherDeductionsCents: 10000,
          netCents: 162108,
        },
        sample.rows[1],
      ],
    });
    expect(xml).toContain("CA Withholding (6.00%)");
    expect(xml).toContain("Other Deductions");
    expect(xml).toContain('ref="A1:H1"');
    expect(xml).toContain("SUM(G5:G6)");
    expect(xml).toContain("SUM(H5:H6)");
    expect(xml).toContain("<v>100</v>");
  });

  it("packages OOXML files into a valid ZIP archive", () => {
    const bytes = buildCpaMonthlyXlsx(sample);
    // ZIP local file header magic PK\x03\x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("[Content_Types].xml");
    expect(text).toContain("xl/workbook.xml");
    expect(text).toContain("xl/styles.xml");
    expect(text).toContain("xl/worksheets/sheet1.xml");
    expect(text).toContain("Fany Espinosa");
  });
});
