import { describe, expect, it } from "vitest";
import { buildCsvString } from "./csvExport";

describe("buildCsvString", () => {
  it("neutralizes spreadsheet formula prefixes in string cells", () => {
    const csv = buildCsvString(
      ["Payee", "Memo", "Note"],
      [
        ["=SUM(A1:A2)", "+cmd|' /C calc'!A0", "@evil()"],
        ["\tleadingTab", "\rleadingCr", "-formula"],
      ]
    );
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain("'+cmd|' /C calc'!A0");
    expect(csv).toContain("'@evil()");
    expect(csv).toContain("'\tleadingTab");
    expect(csv).toContain("\"'\rleadingCr\"");
    expect(csv).toContain("'-formula");
  });

  it("preserves legitimate negative numbers and currency strings", () => {
    const csv = buildCsvString(
      ["AmountNum", "AmountText", "SignedStr"],
      [[-42.5, "-$50.00", "-12.34"]]
    );
    expect(csv).toBe("AmountNum,AmountText,SignedStr\n-42.5,-$50.00,-12.34\n");
  });

  it("escapes commas and double quotes per RFC 4180", () => {
    const csv = buildCsvString(
      ["Payee", "Memo"],
      [['Acme, "LLC"', "Line 1\nLine 2"]]
    );
    expect(csv).toBe('Payee,Memo\n"Acme, ""LLC""","Line 1\nLine 2"\n');
  });
});
