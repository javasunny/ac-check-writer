import { useEffect, useState } from "react";
import { DatePickerInput } from "../components/DatePickerInput";
import { useFeedback } from "../components/FeedbackProvider";
import { PdfPreviewModal } from "../components/PdfPreviewModal";
import { getDb } from "../db/client";
import {
  get1099NecSummaryReport,
  getCheckRegisterReport,
  getEmployeeAnnualSummaryReport,
  getPayrollRegisterReport,
  getQuarterlyTaxSummaryReport,
  type EmployeeAnnualSummaryRow,
  type PayrollRegisterRow,
  type QuarterFilter,
  type QuarterlyTaxSummaryResult,
  type Vendor1099SummaryRow,
} from "../db/reports";
import type { CheckRecord, CheckStatus, PayerProfile } from "../db/types";
import { renderReportPdf, type ReportTableColumn } from "../pdf/reportRenderer";
import { formatCurrency } from "../utils/amountToWords";
import { exportCsvFile } from "../utils/csvExport";
import { maskSsn } from "../utils/masking";

interface ReportsPageProps {
  activeProfile: PayerProfile;
}

type ReportTab =
  | "payroll-register"
  | "employee-annual"
  | "quarterly-tax"
  | "vendor-1099"
  | "check-register";

export function ReportsPage({ activeProfile }: ReportsPageProps) {
  const [tab, setTab] = useState<ReportTab>(
    activeProfile.type === "company" ? "payroll-register" : "check-register"
  );
  const [taxYear, setTaxYear] = useState(new Date().getFullYear());
  const [quarter, setQuarter] = useState<QuarterFilter>("all");
  const [startDate, setStartDate] = useState(`${new Date().getFullYear()}-01-01`);
  const [endDate, setEndDate] = useState(`${new Date().getFullYear()}-12-31`);
  const [statusFilter, setStatusFilter] = useState<CheckStatus | "all">("all");

  const [payrollRows, setPayrollRows] = useState<PayrollRegisterRow[]>([]);
  const [annualRows, setAnnualRows] = useState<EmployeeAnnualSummaryRow[]>([]);
  const [quarterlyData, setQuarterlyData] = useState<QuarterlyTaxSummaryResult>({
    gross_cents: 0,
    paycheck_count: 0,
    taxes: [],
  });
  const [checkRows, setCheckRows] = useState<CheckRecord[]>([]);
  const [vendor1099Rows, setVendor1099Rows] = useState<Vendor1099SummaryRow[]>([]);

  const { toast } = useFeedback();
  const [pdfPreview, setPdfPreview] = useState<{
    title: string;
    fileName: string;
    bytes: Uint8Array;
  } | null>(null);

  useEffect(() => {
    if (activeProfile.type === "personal" && tab !== "check-register") {
      setTab("check-register");
    }
  }, [activeProfile.type, tab]);

  async function runReport() {
    const db = await getDb();
    if (tab === "payroll-register") {
      setPayrollRows(
        await getPayrollRegisterReport(db, activeProfile.id, startDate, endDate)
      );
    } else if (tab === "employee-annual") {
      setAnnualRows(
        await getEmployeeAnnualSummaryReport(db, activeProfile.id, taxYear)
      );
    } else if (tab === "quarterly-tax") {
      setQuarterlyData(
        await getQuarterlyTaxSummaryReport(db, activeProfile.id, taxYear, quarter)
      );
    } else if (tab === "vendor-1099") {
      setVendor1099Rows(
        await get1099NecSummaryReport(db, activeProfile.id, taxYear)
      );
    } else {
      setCheckRows(
        await getCheckRegisterReport(db, activeProfile.id, startDate, endDate, statusFilter)
      );
    }
  }

  useEffect(() => {
    void runReport();
  }, [activeProfile.id, tab, taxYear, quarter, startDate, endDate, statusFilter]);

  function getExportPayload(): {
    title: string;
    fileBase: string;
    headers: string[];
    columns: ReportTableColumn[];
    rows: string[][];
    footer: string;
  } {
    if (tab === "payroll-register") {
      const activeGross = payrollRows
        .filter((r) => r.is_voided === 0)
        .reduce((s, r) => s + r.gross_cents, 0);
      const activeNet = payrollRows
        .filter((r) => r.is_voided === 0)
        .reduce((s, r) => s + r.net_cents, 0);
      return {
        title: `Payroll Register — ${activeProfile.name}`,
        fileBase: `payroll-register-${startDate}-to-${endDate}`,
        headers: ["Pay Date", "Period", "Check #", "Employee", "Gross", "Deductions", "Net", "Status"],
        columns: [
          { header: "Pay Date", width: 70 },
          { header: "Period", width: 130 },
          { header: "Check #", width: 65 },
          { header: "Employee", width: 145 },
          { header: "Gross", width: 80, align: "right" },
          { header: "Deductions", width: 80, align: "right" },
          { header: "Net", width: 80, align: "right" },
          { header: "Status", width: 70 },
        ],
        rows: payrollRows.map((r) => [
          r.pay_date,
          `${r.period_start} - ${r.period_end}`,
          r.check_number,
          r.employee_name,
          formatCurrency(r.gross_cents),
          formatCurrency(r.total_deductions_cents),
          formatCurrency(r.net_cents),
          r.is_voided ? "voided" : "active",
        ]),
        footer: `Active Gross: ${formatCurrency(activeGross)}   |   Active Net: ${formatCurrency(activeNet)}`,
      };
    }

    if (tab === "employee-annual") {
      return {
        title: `Employee Annual Summary (${taxYear}) — ${activeProfile.name}`,
        fileBase: `employee-annual-summary-${taxYear}`,
        headers: ["Employee", "SSN", "Gross", "Federal", "SS", "Medicare", "State", "Local", "Net"],
        columns: [
          { header: "Employee", width: 130 },
          { header: "SSN", width: 80 },
          { header: "Gross", width: 76, align: "right" },
          { header: "Federal", width: 72, align: "right" },
          { header: "SS", width: 72, align: "right" },
          { header: "Medicare", width: 72, align: "right" },
          { header: "State", width: 70, align: "right" },
          { header: "Local", width: 68, align: "right" },
          { header: "Net", width: 80, align: "right" },
        ],
        rows: annualRows.map((r) => [
          r.employee_name,
          maskSsn(r.ssn),
          formatCurrency(r.gross_cents),
          formatCurrency(r.federal_tax_cents),
          formatCurrency(r.ss_tax_cents),
          formatCurrency(r.medicare_tax_cents),
          formatCurrency(r.state_tax_cents),
          formatCurrency(r.local_tax_cents),
          formatCurrency(r.net_cents),
        ]),
        footer: `Total Employees: ${annualRows.length}`,
      };
    }

    if (tab === "quarterly-tax") {
      const qLabel = quarter === "all" ? `Full Year ${taxYear}` : `Q${quarter} ${taxYear}`;
      const totalTax = quarterlyData.taxes.reduce((s, r) => s + r.amount_cents, 0);
      return {
        title: `Quarterly Tax Summary (${qLabel}) — ${activeProfile.name}`,
        fileBase: `quarterly-tax-summary-${taxYear}-${quarter}`,
        headers: ["Tax / Deduction", "Employees", "Paychecks", "Total Amount"],
        columns: [
          { header: "Tax / Deduction", width: 320 },
          { header: "Employees", width: 120, align: "right" },
          { header: "Paychecks", width: 120, align: "right" },
          { header: "Total Amount", width: 160, align: "right" },
        ],
        rows: quarterlyData.taxes.map((t) => [
          t.tax_name,
          String(t.employee_count),
          String(t.paycheck_count),
          formatCurrency(t.amount_cents),
        ]),
        footer: `Gross Wages: ${formatCurrency(quarterlyData.gross_cents)} (${quarterlyData.paycheck_count} paychecks)   |   Total Withheld: ${formatCurrency(totalTax)}`,
      };
    }

    if (tab === "vendor-1099") {
      const total = vendor1099Rows.reduce((s, r) => s + r.total_cents, 0);
      const reportable = vendor1099Rows.filter((r) => r.meets_threshold).length;
      return {
        title: `1099-NEC Vendor Summary (${taxYear}) — ${activeProfile.name}`,
        fileBase: `1099-nec-summary-${taxYear}`,
        headers: ["Payee", "Tax ID", "Address", "Checks", "Total Paid", "1099 Status"],
        columns: [
          { header: "Payee", width: 160 },
          { header: "Tax ID", width: 95 },
          { header: "Address", width: 195 },
          { header: "Checks", width: 55, align: "right" },
          { header: "Total Paid", width: 95, align: "right" },
          { header: "1099 Status", width: 120 },
        ],
        rows: vendor1099Rows.map((r) => [
          r.payee_name,
          r.tax_id || "—",
          r.address || "—",
          String(r.check_count),
          formatCurrency(r.total_cents),
          r.meets_threshold ? "Filing Required (>= $600)" : "Under $600",
        ]),
        footer: `1099 Vendors: ${vendor1099Rows.length} (${reportable} >= $600)   |   Total Paid: ${formatCurrency(total)}`,
      };
    }

    const total = checkRows
      .filter((c) => c.status !== "voided")
      .reduce((s, c) => s + c.amount_cents, 0);
    return {
      title: `Check Register Report — ${activeProfile.name}`,
      fileBase: `check-register-${startDate}-to-${endDate}`,
      headers: ["Check #", "Date", "Payee", "Type", "Amount", "Status", "Memo"],
      columns: [
        { header: "Check #", width: 65 },
        { header: "Date", width: 70 },
        { header: "Payee", width: 180 },
        { header: "Type", width: 60 },
        { header: "Amount", width: 85, align: "right" },
        { header: "Status", width: 65 },
        { header: "Memo", width: 195 },
      ],
      rows: checkRows.map((c) => [
        c.check_number,
        c.check_date,
        c.payee_name,
        c.check_type,
        formatCurrency(c.amount_cents),
        c.status,
        c.memo,
      ]),
      footer: `Checks: ${checkRows.length}   |   Active Total: ${formatCurrency(total)}`,
    };
  }

  async function handleExportCsv() {
    const p = getExportPayload();
    const dest = await exportCsvFile(`${p.fileBase}.csv`, p.headers, p.rows);
    if (dest) {
      toast.success(`Exported CSV: ${dest}`);
    }
  }

  async function handlePreviewPdf() {
    const p = getExportPayload();
    const bytes = await renderReportPdf({
      title: p.title,
      subtitle: `Generated for ${activeProfile.name}`,
      columns: p.columns,
      rows: p.rows,
      footerSummary: p.footer,
    });
    setPdfPreview({
      title: p.title,
      fileName: `${p.fileBase}.pdf`,
      bytes,
    });
  }

  return (
    <div className="page-stack">
      <div className="card">
        <div className="card-header-row">
          <div>
            <h1>Reports</h1>
            <p className="muted">
              Export payroll and check register summaries to CSV or PDF.
            </p>
          </div>
          <div className="button-group">
            <button type="button" className="btn" onClick={() => void handleExportCsv()}>
              Export CSV
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handlePreviewPdf()}
            >
              Preview / Save PDF
            </button>
          </div>
        </div>

        <div className="tabs">
          {activeProfile.type === "company" && (
            <>
              <button
                type="button"
                className={`tab-btn ${tab === "payroll-register" ? "active" : ""}`}
                onClick={() => setTab("payroll-register")}
              >
                Payroll Register
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === "employee-annual" ? "active" : ""}`}
                onClick={() => setTab("employee-annual")}
              >
                Employee Annual Summary
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === "quarterly-tax" ? "active" : ""}`}
                onClick={() => setTab("quarterly-tax")}
              >
                Quarterly Tax Summary
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === "vendor-1099" ? "active" : ""}`}
                onClick={() => setTab("vendor-1099")}
              >
                1099-NEC Summary
              </button>
            </>
          )}
          <button
            type="button"
            className={`tab-btn ${tab === "check-register" ? "active" : ""}`}
            onClick={() => setTab("check-register")}
          >
            Check Register
          </button>
        </div>

        <div className="filter-bar">
          {(tab === "payroll-register" || tab === "check-register") && (
            <>
              <label className="inline-label">
                From:{" "}
                <DatePickerInput
                  value={startDate}
                  onChange={setStartDate}
                  ariaLabel="Start Date"
                />
              </label>
              <label className="inline-label">
                To:{" "}
                <DatePickerInput
                  value={endDate}
                  onChange={setEndDate}
                  ariaLabel="End Date"
                />
              </label>
            </>
          )}
          {tab === "vendor-1099" && (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Payee</th>
                  <th>Tax ID</th>
                  <th>Address</th>
                  <th className="num-col">Checks</th>
                  <th className="num-col">Total Paid</th>
                  <th>1099 Status</th>
                </tr>
              </thead>
              <tbody>
                {vendor1099Rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="muted">
                      No 1099-eligible vendor payments found for {taxYear}. Mark
                      contractors as 1099-NEC Eligible in Payees.
                    </td>
                  </tr>
                ) : (
                  vendor1099Rows.map((r) => (
                    <tr key={r.payee_id}>
                      <td>
                        <strong>{r.payee_name}</strong>
                      </td>
                      <td className="mono-num">{r.tax_id || "—"}</td>
                      <td>{r.address || "—"}</td>
                      <td className="num-col">{r.check_count}</td>
                      <td className="num-col">
                        <strong>{formatCurrency(r.total_cents)}</strong>
                      </td>
                      <td>
                        <span
                          className={`status-pill ${
                            r.meets_threshold ? "status-voided" : "status-printed"
                          }`}
                        >
                          {r.meets_threshold ? "≥ $600 Required" : "Under $600"}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {tab === "check-register" && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as CheckStatus | "all")}
            >
              <option value="all">All Statuses</option>
              <option value="printed">Printed</option>
              <option value="cleared">Cleared</option>
              <option value="voided">Voided</option>
            </select>
          )}
          {(tab === "employee-annual" || tab === "quarterly-tax" || tab === "vendor-1099") && (
            <label className="inline-label">
              Tax Year:{" "}
              <input
                type="number"
                className="year-input"
                value={taxYear}
                onChange={(e) => setTaxYear(Number.parseInt(e.target.value, 10) || new Date().getFullYear())}
              />
            </label>
          )}
          {tab === "quarterly-tax" && (
            <select
              value={quarter}
              onChange={(e) => setQuarter(e.target.value as QuarterFilter)}
            >
              <option value="all">Full Year (W-2 Prep)</option>
              <option value="1">Q1 (Jan–Mar, Form 941)</option>
              <option value="2">Q2 (Apr–Jun, Form 941)</option>
              <option value="3">Q3 (Jul–Sep, Form 941)</option>
              <option value="4">Q4 (Oct–Dec, Form 941)</option>
            </select>
          )}
        </div>

        <div className="table-scroll">
          {tab === "payroll-register" && (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Pay Date</th>
                  <th>Period</th>
                  <th>Check #</th>
                  <th>Employee</th>
                  <th className="num-col">Gross</th>
                  <th className="num-col">Deductions</th>
                  <th className="num-col">Net</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {payrollRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="muted">
                      No payroll records found in this date range.
                    </td>
                  </tr>
                ) : (
                  payrollRows.map((r) => (
                    <tr key={r.paycheck_id} className={r.is_voided ? "row-voided" : ""}>
                      <td className="mono-num">{r.pay_date}</td>
                      <td className="mono-num">
                        {r.period_start} – {r.period_end}
                      </td>
                      <td className="mono-num">{r.check_number}</td>
                      <td>{r.employee_name}</td>
                      <td className="num-col">{formatCurrency(r.gross_cents)}</td>
                      <td className="num-col">{formatCurrency(r.total_deductions_cents)}</td>
                      <td className="num-col">{formatCurrency(r.net_cents)}</td>
                      <td>{r.is_voided ? "voided" : "active"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {tab === "employee-annual" && (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>SSN</th>
                  <th className="num-col">Gross</th>
                  <th className="num-col">Federal</th>
                  <th className="num-col">SS</th>
                  <th className="num-col">Medicare</th>
                  <th className="num-col">State</th>
                  <th className="num-col">Local</th>
                  <th className="num-col">Net</th>
                </tr>
              </thead>
              <tbody>
                {annualRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="muted">
                      No employee earnings found for {taxYear}.
                    </td>
                  </tr>
                ) : (
                  annualRows.map((r) => (
                    <tr key={r.employee_id}>
                      <td>{r.employee_name}</td>
                      <td className="mono-num">{maskSsn(r.ssn) || "—"}</td>
                      <td className="num-col">{formatCurrency(r.gross_cents)}</td>
                      <td className="num-col">{formatCurrency(r.federal_tax_cents)}</td>
                      <td className="num-col">{formatCurrency(r.ss_tax_cents)}</td>
                      <td className="num-col">{formatCurrency(r.medicare_tax_cents)}</td>
                      <td className="num-col">{formatCurrency(r.state_tax_cents)}</td>
                      <td className="num-col">{formatCurrency(r.local_tax_cents)}</td>
                      <td className="num-col">
                        <strong>{formatCurrency(r.net_cents)}</strong>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {tab === "quarterly-tax" && (
            <div>
              <p className="muted" style={{ marginBottom: 10 }}>
                Gross Wages: <strong>{formatCurrency(quarterlyData.gross_cents)}</strong>{" "}
                ({quarterlyData.paycheck_count} active paychecks)
              </p>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tax / Deduction</th>
                    <th className="num-col">Employees</th>
                    <th className="num-col">Paychecks</th>
                    <th className="num-col">Total Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {quarterlyData.taxes.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="muted">
                        No withholding data found for this period.
                      </td>
                    </tr>
                  ) : (
                    quarterlyData.taxes.map((t) => (
                      <tr key={t.tax_name}>
                        <td>{t.tax_name}</td>
                        <td className="num-col">{t.employee_count}</td>
                        <td className="num-col">{t.paycheck_count}</td>
                        <td className="num-col">
                          <strong>{formatCurrency(t.amount_cents)}</strong>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {tab === "vendor-1099" && (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Payee</th>
                  <th>Tax ID</th>
                  <th>Address</th>
                  <th className="num-col">Checks</th>
                  <th className="num-col">Total Paid</th>
                  <th>1099 Status</th>
                </tr>
              </thead>
              <tbody>
                {vendor1099Rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="muted">
                      No 1099-eligible vendor payments found for {taxYear}. Mark
                      contractors as 1099-NEC Eligible in Payees.
                    </td>
                  </tr>
                ) : (
                  vendor1099Rows.map((r) => (
                    <tr key={r.payee_id}>
                      <td>
                        <strong>{r.payee_name}</strong>
                      </td>
                      <td className="mono-num">{r.tax_id || "—"}</td>
                      <td>{r.address || "—"}</td>
                      <td className="num-col">{r.check_count}</td>
                      <td className="num-col">
                        <strong>{formatCurrency(r.total_cents)}</strong>
                      </td>
                      <td>
                        <span
                          className={`status-pill ${
                            r.meets_threshold ? "status-voided" : "status-printed"
                          }`}
                        >
                          {r.meets_threshold ? "≥ $600 Required" : "Under $600"}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {tab === "check-register" && (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Check #</th>
                  <th>Date</th>
                  <th>Payee</th>
                  <th>Type</th>
                  <th className="num-col">Amount</th>
                  <th>Status</th>
                  <th>Memo</th>
                </tr>
              </thead>
              <tbody>
                {checkRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="muted">
                      No checks found in this date range.
                    </td>
                  </tr>
                ) : (
                  checkRows.slice(0, 200).map((c) => (
                    <tr key={c.id} className={c.status === "voided" ? "row-voided" : ""}>
                      <td className="mono-num">{c.check_number}</td>
                      <td className="mono-num">{c.check_date}</td>
                      <td>{c.payee_name}</td>
                      <td>{c.check_type}</td>
                      <td className="num-col">{formatCurrency(c.amount_cents)}</td>
                      <td>{c.status}</td>
                      <td>{c.memo || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {pdfPreview && (
        <PdfPreviewModal
          title={pdfPreview.title}
          fileName={pdfPreview.fileName}
          pdfBytes={pdfPreview.bytes}
          onClose={() => setPdfPreview(null)}
        />
      )}
    </div>
  );
}
