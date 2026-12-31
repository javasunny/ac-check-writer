import { describe, expect, it } from "vitest";
import {
  DEFAULT_CPA_BODY_TEMPLATE,
  DEFAULT_CPA_SUBJECT_TEMPLATE,
  renderEmailTemplate,
} from "./emailSettings";

describe("emailSettings template rendering", () => {
  const vars = {
    company: "AC GROUP USA INC",
    month: "December",
    year: "2026",
    paychecks: "8",
    hours: "209.40",
    gross: "$3,969.20",
    fica: "$303.64",
    state_tax: "$196.48",
    net: "$3,469.08",
  };

  it("renders default subject and body templates with dynamic values", () => {
    expect(renderEmailTemplate(DEFAULT_CPA_SUBJECT_TEMPLATE, vars)).toBe(
      "AC GROUP USA INC - Payroll Summary (December 2026)"
    );
    const body = renderEmailTemplate(DEFAULT_CPA_BODY_TEMPLATE, vars);
    expect(body).toContain("AC GROUP USA INC for December 2026");
    expect(body).toContain("Totals (8 paychecks):");
    expect(body).toContain("$3,969.20");
    expect(body).toContain("$303.64");
    expect(body).toContain("$196.48");
    expect(body).toContain("$3,469.08");
  });

  it("preserves unknown placeholders untouched", () => {
    expect(renderEmailTemplate("Hello {unknown} for {month}", vars)).toBe(
      "Hello {unknown} for December"
    );
  });
});
