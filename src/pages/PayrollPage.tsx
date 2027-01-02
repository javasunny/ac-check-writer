import { useEffect, useState } from "react";
import { DatePickerInput } from "../components/DatePickerInput";
import { useFeedback } from "../components/FeedbackProvider";
import { PdfPreviewModal } from "../components/PdfPreviewModal";
import { TimecardPanel } from "../components/TimecardPanel";
import { getDb } from "../db/client";
import { findDuplicateCheckNumbers } from "../db/checks";
import {
  employeeFullName,
  listEmployeeDeductionDefaults,
  listEmployees,
} from "../db/employees";
import {
  finalizePayRun,
  getEmployeeYtdSummary,
  getLastEmployeeHoursMap,
  getSsWageBaseForYear,
  listPayRuns,
  type EmployeeYtdSummary,
  type LastEmployeeHours,
  type PayRunSummary,
} from "../db/payroll";
import { listDeductionTypes, listEarningTypes } from "../db/payrollTemplates";
import { listBankAccounts } from "../db/profiles";
import type {
  BankAccount,
  CalcMode,
  DeductionType,
  EarningType,
  Employee,
  LayoutKey,
  PayerProfile,
  PrintMode,
} from "../db/types";
import {
  checkSsWageBaseWarning,
  computePaycheck,
  formatHoursHundredths,
  getDefaultPayrollDates,
  parseHoursToHundredths,
  type ComputedPaycheck,
} from "../payroll/computePaycheck";
import {
  createEmptyTimecardDay,
  enumeratePeriodDates,
  evaluateTimecardDay,
  formatMinutesToTime,
  summarizeTimecard,
  type TimecardDayDraft,
} from "../payroll/timecard";
import { loadMicrFontBytes } from "../pdf/checkRenderer";
import { getLayoutsForProfileType } from "../pdf/layouts";
import { renderPayrollChecksPdf } from "../pdf/payrollRenderer";
import { formatCurrency, parseDollarsToCents } from "../utils/amountToWords";
import { loadSignatureImage } from "../utils/signatureFile";

interface PayrollPageProps {
  activeProfile: PayerProfile;
}

interface PaycheckDraftDeduction {
  deductionTypeId: number;
  label: string;
  calcMode: CalcMode;
  fixedAmount: string;
  ratePercent: string;
}

interface PaycheckDraft {
  employee: Employee;
  selected: boolean;
  regularHours: string;
  overtimeHours: string;
  bonusLabel: string;
  bonusAmount: string;
  memo: string;
  deductions: PaycheckDraftDeduction[];
  ytdBefore: EmployeeYtdSummary | null;
  timecardDays: TimecardDayDraft[];
}

export function PayrollPage({ activeProfile }: PayrollPageProps) {
  const [defaultDates] = useState(() => getDefaultPayrollDates());
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [selectedBankId, setSelectedBankId] = useState<number>(0);
  const [periodStart, setPeriodStart] = useState(defaultDates.periodStart);
  const [periodEnd, setPeriodEnd] = useState(defaultDates.periodEnd);
  const [payDate, setPayDate] = useState(defaultDates.payDate);
  const [startingCheckNumber, setStartingCheckNumber] = useState("1001");
  const [layoutKey, setLayoutKey] = useState<LayoutKey>(activeProfile.default_layout);
  const [printMode, setPrintMode] = useState<PrintMode>("blank");

  const [earningTypes, setEarningTypes] = useState<EarningType[]>([]);
  const [deductionTypes, setDeductionTypes] = useState<DeductionType[]>([]);
  const [drafts, setDrafts] = useState<PaycheckDraft[]>([]);
  const [lastHoursMap, setLastHoursMap] = useState<Record<number, LastEmployeeHours>>({});
  const [ssWageBaseCents, setSsWageBaseCents] = useState(18_450_000);
  const [history, setHistory] = useState<PayRunSummary[]>([]);

  const [pdfPreview, setPdfPreview] = useState<{
    title: string;
    fileName: string;
    bytes: Uint8Array;
  } | null>(null);
  const { toast, confirm } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const companyLayouts = getLayoutsForProfileType("company");
  const taxYear = Number.parseInt(payDate.slice(0, 4), 10) || new Date().getFullYear();

  async function loadInitial() {
    const db = await getDb();
    const [banks, earns, deds, emps, runs, ssBase, lastHours] = await Promise.all([
      listBankAccounts(db, activeProfile.id),
      listEarningTypes(db, activeProfile.id, false),
      listDeductionTypes(db, activeProfile.id, false),
      listEmployees(db, activeProfile.id, true),
      listPayRuns(db, activeProfile.id),
      getSsWageBaseForYear(db, taxYear),
      getLastEmployeeHoursMap(db, activeProfile.id),
    ]);

    setBankAccounts(banks);
    setSelectedBankId(banks[0]?.id ?? 0);
    setStartingCheckNumber(String(banks[0]?.next_check_number ?? 1001));
    setEarningTypes(earns);
    setDeductionTypes(deds);
    setHistory(runs);
    setSsWageBaseCents(ssBase);
    setLastHoursMap(lastHours);

    const periodDates = enumeratePeriodDates(periodStart, periodEnd);
    const built: PaycheckDraft[] = [];
    for (const emp of emps) {
      const [defaults, ytd] = await Promise.all([
        listEmployeeDeductionDefaults(db, emp.id),
        getEmployeeYtdSummary(db, emp.id, taxYear),
      ]);
      const dedRows: PaycheckDraftDeduction[] = deds.map((dt) => {
        const saved = defaults.find((d) => d.deduction_type_id === dt.id);
        if (saved) {
          if (saved.is_enabled === 1) {
            return {
              deductionTypeId: dt.id,
              label: dt.name,
              calcMode: saved.calc_mode,
              fixedAmount: (saved.fixed_amount_cents / 100).toFixed(2),
              ratePercent: (saved.rate_bp / 100).toFixed(2),
            };
          }
          return {
            deductionTypeId: dt.id,
            label: dt.name,
            calcMode: saved.calc_mode,
            fixedAmount: "0.00",
            ratePercent: "0.00",
          };
        }
        if (dt.default_rate_bp > 0) {
          return {
            deductionTypeId: dt.id,
            label: dt.name,
            calcMode: "percent",
            fixedAmount: "0.00",
            ratePercent: (dt.default_rate_bp / 100).toFixed(2),
          };
        }
        return {
          deductionTypeId: dt.id,
          label: dt.name,
          calcMode: "fixed",
          fixedAmount: "0.00",
          ratePercent: "0.00",
        };
      });
      const defaultRegular =
        emp.pay_type === "hourly"
          ? emp.pay_frequency === "biweekly"
            ? "80"
            : "0"
          : "0";
      built.push({
        employee: emp,
        selected: true,
        regularHours: defaultRegular,
        overtimeHours: "0",
        bonusLabel: "Bonus",
        bonusAmount: "0.00",
        memo: "",
        deductions: dedRows,
        ytdBefore: ytd,
        timecardDays: periodDates.map(createEmptyTimecardDay),
      });
    }
    setDrafts(built);
  }

  useEffect(() => {
    const dates = enumeratePeriodDates(periodStart, periodEnd);
    if (dates.length === 0) return;
    setDrafts((prev) =>
      prev.map((d) => {
        const existing = new Map(d.timecardDays.map((t) => [t.workDate, t]));
        return {
          ...d,
          timecardDays: dates.map((dt) => existing.get(dt) ?? createEmptyTimecardDay(dt)),
        };
      })
    );
  }, [periodStart, periodEnd]);

  useEffect(() => {
    setLayoutKey(
      companyLayouts.some((l) => l.key === activeProfile.default_layout)
        ? activeProfile.default_layout
        : "check-top"
    );
    setStep(1);
    void loadInitial();
  }, [activeProfile.id]);

  const regularEarningId =
    earningTypes.find((e) => e.code === "REGULAR")?.id ?? null;
  const overtimeEarningId =
    earningTypes.find((e) => e.code === "OVERTIME")?.id ?? null;

  function evaluateDraft(draft: PaycheckDraft): {
    computed: ComputedPaycheck | null;
    error: string | null;
    ssWarning: string | null;
  } {
    try {
      const bonusCents = parseDollarsToCents(draft.bonusAmount) ?? 0;
      const computed = computePaycheck({
        payType: draft.employee.pay_type,
        payFrequency: draft.employee.pay_frequency,
        hourlyRateCents: draft.employee.hourly_rate_cents,
        annualSalaryCents: draft.employee.annual_salary_cents,
        overtimeMultiplierBp: draft.employee.overtime_multiplier_bp,
        regularHoursHundredths: parseHoursToHundredths(draft.regularHours),
        overtimeHoursHundredths: parseHoursToHundredths(draft.overtimeHours),
        regularEarningTypeId: regularEarningId,
        overtimeEarningTypeId: overtimeEarningId,
        extraEarnings:
          bonusCents > 0
            ? [
                {
                  earningTypeId: null,
                  label: draft.bonusLabel || "Bonus",
                  hoursHundredths: 0,
                  rateCents: 0,
                  fixedAmountCents: bonusCents,
                },
              ]
            : [],
        deductions: draft.deductions.map((d) => ({
          deductionTypeId: d.deductionTypeId,
          label: d.label,
          calcMode: d.calcMode,
          fixedAmountCents: parseDollarsToCents(d.fixedAmount) ?? 0,
          rateBp: Math.round((Number.parseFloat(d.ratePercent) || 0) * 100),
        })),
      });

      const ssWarning = checkSsWageBaseWarning({
        ytdGrossBeforeCents: draft.ytdBefore?.grossCents ?? 0,
        currentGrossCents: computed.grossCents,
        ssWageBaseCents,
      });

      return { computed, error: null, ssWarning };
    } catch (err) {
      return {
        computed: null,
        error: err instanceof Error ? err.message : String(err),
        ssWarning: null,
      };
    }
  }

  function applyFicaToDraft(empId: number) {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.employee.id !== empId) return d;
        return {
          ...d,
          deductions: d.deductions.map((row) => {
            const dt = deductionTypes.find((t) => t.id === row.deductionTypeId);
            if (dt && dt.default_rate_bp > 0) {
              return {
                ...row,
                calcMode: "percent",
                ratePercent: (dt.default_rate_bp / 100).toFixed(2),
              };
            }
            if (dt?.code === "SS_TAX") {
              return { ...row, calcMode: "percent", ratePercent: "6.20" };
            }
            if (dt?.code === "MEDICARE") {
              return { ...row, calcMode: "percent", ratePercent: "1.45" };
            }
            return row;
          }),
        };
      })
    );
  }

  const selectedDrafts = drafts.filter((d) => d.selected);
  const startNo = Number.parseInt(startingCheckNumber, 10) || 1001;

  async function handleFinalizeAndPrint() {
    setError(null);
    const bank = bankAccounts.find((b) => b.id === selectedBankId);
    if (!bank) {
      setError("No bank account selected.");
      return;
    }

    const items = [];
    for (let i = 0; i < selectedDrafts.length; i++) {
      const d = selectedDrafts[i];
      const evalRes = evaluateDraft(d);
      if (!evalRes.computed) {
        setError(`${employeeFullName(d.employee)}: ${evalRes.error}`);
        return;
      }
      const nonEmptyTimecards = d.timecardDays
        .map(evaluateTimecardDay)
        .filter((tc) => tc.timeIn.trim() || tc.timeOut.trim() || tc.workedMinutes > 0)
        .map((tc) => ({
          work_date: tc.workDate,
          time_in: tc.inMinutes !== null ? formatMinutesToTime(tc.inMinutes) : tc.timeIn.trim(),
          time_out: tc.outMinutes !== null ? formatMinutesToTime(tc.outMinutes) : tc.timeOut.trim(),
          deduct_lunch: (tc.deductLunch ? 1 : 0) as 0 | 1,
          lunch_minutes: tc.deductLunch ? 30 : 0,
          worked_minutes: tc.workedMinutes,
          notes: tc.notes || tc.ocrWarning || "",
        }));

      items.push({
        employeeId: d.employee.id,
        employeeName: employeeFullName(d.employee),
        employeeSsn: d.employee.ssn,
        checkNumber: String(startNo + i),
        memo: d.memo,
        computed: evalRes.computed,
        timecards: nonEmptyTimecards,
      });
    }

    setBusy(true);
    try {
      const db = await getDb();
      const duplicates = await findDuplicateCheckNumbers(
        db,
        bank.id,
        items.map((i) => i.checkNumber)
      );
      if (duplicates.length > 0) {
        const proceed = await confirm({
          title: "Duplicate Check Number(s)",
          message: `Check number(s) ${duplicates.join(
            ", "
          )} already exist in ${bank.bank_name}'s register. Continue finalizing this payroll run anyway?`,
          confirmLabel: "Continue Anyway",
          cancelLabel: "Cancel",
          danger: true,
        });
        if (!proceed) {
          setBusy(false);
          return;
        }
      }
      const result = await finalizePayRun(db, {
        payerProfileId: activeProfile.id,
        bankAccountId: bank.id,
        periodStart,
        periodEnd,
        payDate,
        layoutKey,
        printMode,
        items,
      });

      const [micrFontBytes, sig, logo] = await Promise.all([
        printMode === "blank" ? loadMicrFontBytes() : Promise.resolve(undefined),
        loadSignatureImage(activeProfile.signature_path),
        loadSignatureImage(activeProfile.logo_path),
      ]);

      const cityStateZip = [
        activeProfile.city,
        [activeProfile.state, activeProfile.zip].filter(Boolean).join(" "),
      ]
        .filter(Boolean)
        .join(", ");

      const pdfBytes = await renderPayrollChecksPdf({
        layoutKey,
        printMode,
        offsetXPt: activeProfile.offset_x_pt,
        offsetYPt: activeProfile.offset_y_pt,
        payer: {
          type: "company",
          name: activeProfile.name,
          addressLine1: activeProfile.address_line1,
          addressLine2: activeProfile.address_line2,
          cityStateZip,
          phone: activeProfile.phone,
          voidAfterDays: activeProfile.void_after_days,
        },
        bank: {
          bankName: bank.bank_name,
          bankAddress: bank.bank_address,
          routingNumber: bank.routing_number,
          fractionalNumber: bank.fractional_number,
          accountNumber: bank.account_number,
        },
        items: items.map((item, idx) => ({
          checkNumber: item.checkNumber,
          checkDate: payDate,
          periodStart,
          periodEnd,
          employeeName: item.employeeName,
          employeeSsn: item.employeeSsn,
          memo: item.memo,
          computed: item.computed,
          ytd: result.paychecks[idx].ytdAfter,
        })),
        micrFontBytes,
        signatureImageBytes: sig?.bytes,
        signatureImageMime: sig?.mime,
        logoImageBytes: logo?.bytes,
        logoImageMime: logo?.mime,
      });

      setPdfPreview({
        title: `Pay Run #${result.payRunId} (${items.length} paycheck${items.length > 1 ? "s" : ""})`,
        fileName: `payroll-run-${payDate}.pdf`,
        bytes: pdfBytes,
      });

      toast.success(`Finalized Pay Run #${result.payRunId} with ${items.length} paycheck(s).`);
      setStep(1);
      await loadInitial();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-stack">
      <div className="card">
        <div className="card-header-row">
          <div>
            <h1>Payroll Run Wizard</h1>
            <p className="muted">
              Step {step} of 4 —{" "}
              {step === 1
                ? "Pay Period & Bank"
                : step === 2
                ? "Select Employees"
                : step === 3
                ? "Enter Hours & Deductions"
                : "Review & Print"}
            </p>
          </div>
          <div className="wizard-steps">
            {[1, 2, 3, 4].map((n) => (
              <span
                key={n}
                className={`step-dot ${step === n ? "active" : step > n ? "done" : ""}`}
              >
                {n}
              </span>
            ))}
          </div>
        </div>

        {error && <div className="banner banner-error">{error}</div>}

        {step === 1 && (
          <div className="form-grid">
            <label className="field">
              <span>Period Start</span>
              <DatePickerInput
                value={periodStart}
                onChange={setPeriodStart}
                ariaLabel="Period Start"
              />
            </label>
            <label className="field">
              <span>Period End</span>
              <DatePickerInput
                value={periodEnd}
                onChange={setPeriodEnd}
                ariaLabel="Period End"
              />
            </label>
            <label className="field">
              <span>Pay Date (Check Date)</span>
              <DatePickerInput
                value={payDate}
                onChange={setPayDate}
                ariaLabel="Pay Date"
                align="right"
              />
            </label>
            <label className="field">
              <span>Bank Account</span>
              <select
                value={selectedBankId}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  setSelectedBankId(id);
                  const b = bankAccounts.find((x) => x.id === id);
                  if (b) setStartingCheckNumber(String(b.next_check_number));
                }}
              >
                {bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bank_name} (••••{b.account_number.slice(-4)})
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Starting Check #</span>
              <input
                type="text"
                value={startingCheckNumber}
                onChange={(e) => setStartingCheckNumber(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Print Mode</span>
              <select
                value={printMode}
                onChange={(e) => setPrintMode(e.target.value as PrintMode)}
              >
                <option value="blank">Blank Check Stock (+ MICR)</option>
                <option value="preprinted">Pre-printed Check</option>
              </select>
            </label>
            <label className="field field-span-2">
              <span>Layout</span>
              <select
                value={layoutKey}
                onChange={(e) => setLayoutKey(e.target.value as LayoutKey)}
              >
                {companyLayouts.map((l) => (
                  <option key={l.key} value={l.key}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {step === 2 && (
          <div>
            {drafts.length === 0 ? (
              <p className="muted">
                No active employees found. Add employees in the Employees tab first.
              </p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Include</th>
                    <th>Employee</th>
                    <th>Type</th>
                    <th>Frequency</th>
                    <th className="num-col">Rate / Salary</th>
                    <th className="num-col">YTD Gross</th>
                  </tr>
                </thead>
                <tbody>
                  {drafts.map((d) => (
                    <tr key={d.employee.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={d.selected}
                          onChange={(e) =>
                            setDrafts((prev) =>
                              prev.map((row) =>
                                row.employee.id === d.employee.id
                                  ? { ...row, selected: e.target.checked }
                                  : row
                              )
                            )
                          }
                        />
                      </td>
                      <td>
                        <strong>{employeeFullName(d.employee)}</strong>
                      </td>
                      <td>{d.employee.pay_type}</td>
                      <td>{d.employee.pay_frequency}</td>
                      <td className="num-col">
                        {d.employee.pay_type === "hourly"
                          ? `${formatCurrency(d.employee.hourly_rate_cents)}/hr`
                          : `${formatCurrency(d.employee.annual_salary_cents)}/yr`}
                      </td>
                      <td className="num-col">{formatCurrency(d.ytdBefore?.grossCents ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="page-stack">
            {selectedDrafts.map((d) => {
              const ev = evaluateDraft(d);
              return (
                <div key={d.employee.id} className="subcard">
                  <div className="card-header-row">
                    <div>
                      <h3>{employeeFullName(d.employee)}</h3>
                      <span className="muted small">
                        {d.employee.pay_type === "hourly"
                          ? `Hourly ${formatCurrency(d.employee.hourly_rate_cents)}/hr (OT ${(
                              d.employee.overtime_multiplier_bp / 10000
                            ).toFixed(2)}x)`
                          : `Salary ${formatCurrency(d.employee.annual_salary_cents)}/yr (${d.employee.pay_frequency})`}
                      </span>
                    </div>
                    <div className="button-group" style={{ flexWrap: "wrap" }}>
                      {d.employee.pay_type === "hourly" && lastHoursMap[d.employee.id] && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            const last = lastHoursMap[d.employee.id];
                            setDrafts((prev) =>
                              prev.map((row) =>
                                row.employee.id === d.employee.id
                                  ? {
                                      ...row,
                                      regularHours: formatHoursHundredths(
                                        last.regularHoursHundredths
                                      ),
                                      overtimeHours: formatHoursHundredths(
                                        last.overtimeHoursHundredths
                                      ),
                                    }
                                  : row
                              )
                            );
                          }}
                        >
                          Copy Last Hours
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => applyFicaToDraft(d.employee.id)}
                      >
                        Apply Default Rates
                      </button>
                    </div>
                  </div>

                  {ev.ssWarning && <div className="banner banner-warn">{ev.ssWarning}</div>}
                  {ev.error && <div className="banner banner-error">{ev.error}</div>}

                  {d.employee.pay_type === "hourly" && (
                    <TimecardPanel
                      employeeName={employeeFullName(d.employee)}
                      periodStart={periodStart}
                      periodEnd={periodEnd}
                      days={d.timecardDays}
                      onChange={(nextDays) => {
                        const tcSummary = summarizeTimecard(nextDays);
                        setDrafts((prev) =>
                          prev.map((r) =>
                            r.employee.id === d.employee.id
                              ? {
                                  ...r,
                                  timecardDays: nextDays,
                                  regularHours: formatHoursHundredths(
                                    tcSummary.regularHundredths
                                  ),
                                  overtimeHours: formatHoursHundredths(
                                    tcSummary.overtimeHundredths
                                  ),
                                }
                              : r
                          )
                        );
                      }}
                    />
                  )}

                  <div className="form-grid">
                    {d.employee.pay_type === "hourly" && (
                      <>
                        <label className="field">
                          <span>Regular Hours</span>
                          <input
                            type="text"
                            value={d.regularHours}
                            onChange={(e) =>
                              setDrafts((prev) =>
                                prev.map((r) =>
                                  r.employee.id === d.employee.id
                                    ? { ...r, regularHours: e.target.value }
                                    : r
                                )
                              )
                            }
                          />
                        </label>
                        <label className="field">
                          <span>Overtime Hours</span>
                          <input
                            type="text"
                            value={d.overtimeHours}
                            onChange={(e) =>
                              setDrafts((prev) =>
                                prev.map((r) =>
                                  r.employee.id === d.employee.id
                                    ? { ...r, overtimeHours: e.target.value }
                                    : r
                                )
                              )
                            }
                          />
                        </label>
                      </>
                    )}
                    <label className="field">
                      <span>Extra Earning ($)</span>
                      <input
                        type="text"
                        value={d.bonusAmount}
                        onChange={(e) =>
                          setDrafts((prev) =>
                            prev.map((r) =>
                              r.employee.id === d.employee.id
                                ? { ...r, bonusAmount: e.target.value }
                                : r
                            )
                          )
                        }
                      />
                    </label>
                  </div>

                  <div className="form-grid">
                    {d.deductions.map((ded, idx) => (
                      <label key={ded.deductionTypeId} className="field">
                        <span>
                          {ded.label}{" "}
                          {ded.calcMode === "percent" ? "(%)" : "($)"}
                        </span>
                        <input
                          type="text"
                          value={
                            ded.calcMode === "percent"
                              ? ded.ratePercent
                              : ded.fixedAmount
                          }
                          onChange={(e) =>
                            setDrafts((prev) =>
                              prev.map((r) =>
                                r.employee.id === d.employee.id
                                  ? {
                                      ...r,
                                      deductions: r.deductions.map((x, xi) =>
                                        xi === idx
                                          ? x.calcMode === "percent"
                                            ? { ...x, ratePercent: e.target.value }
                                            : { ...x, fixedAmount: e.target.value }
                                          : x
                                      ),
                                    }
                                  : r
                              )
                            )
                          }
                        />
                      </label>
                    ))}
                  </div>

                  {ev.computed && (
                    <div className="totals-strip">
                      <span>
                        Gross: <strong>{formatCurrency(ev.computed.grossCents)}</strong>
                      </span>
                      <span>
                        Deductions:{" "}
                        <strong>{formatCurrency(ev.computed.totalDeductionsCents)}</strong>
                      </span>
                      <span>
                        Net Pay: <strong>{formatCurrency(ev.computed.netCents)}</strong>
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {step === 4 && (
          <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Check #</th>
                <th>Employee</th>
                <th className="num-col">Gross Pay</th>
                <th className="num-col">Deductions</th>
                <th className="num-col">Net Pay</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {selectedDrafts.map((d, i) => {
                const ev = evaluateDraft(d);
                return (
                  <tr key={d.employee.id}>
                    <td className="mono-num">{startNo + i}</td>
                    <td>{employeeFullName(d.employee)}</td>
                    <td className="num-col">{ev.computed ? formatCurrency(ev.computed.grossCents) : "—"}</td>
                    <td className="num-col">
                      {ev.computed
                        ? formatCurrency(ev.computed.totalDeductionsCents)
                        : "—"}
                    </td>
                    <td className="num-col">
                      <strong>
                        {ev.computed ? formatCurrency(ev.computed.netCents) : "—"}
                      </strong>
                    </td>
                    <td>
                      {ev.error ? (
                        <span className="text-error">{ev.error}</span>
                      ) : (
                        <span className="text-ok">Ready</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}

        <div className="form-actions">
          {step > 1 && (
            <button
              type="button"
              className="btn"
              onClick={() => setStep((s) => (s - 1) as 1 | 2 | 3 | 4)}
            >
              Back
            </button>
          )}
          {step < 4 ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={step === 2 && selectedDrafts.length === 0}
              onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3 | 4)}
            >
              Next
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || selectedDrafts.length === 0}
              onClick={() => void handleFinalizeAndPrint()}
            >
              {busy ? "Finalizing..." : "Finalize & Print Paychecks"}
            </button>
          )}
        </div>
      </div>

      {history.length > 0 && (
        <div className="card">
          <h2>Recent Pay Runs</h2>
          <table className="data-table">
            <thead>
              <tr>
                <th>Run #</th>
                <th>Period</th>
                <th>Pay Date</th>
                <th className="num-col">Checks</th>
                <th className="num-col">Active Gross</th>
                <th className="num-col">Active Net</th>
              </tr>
            </thead>
            <tbody>
              {history.map((run) => (
                <tr key={run.id}>
                  <td className="mono-num">#{run.id}</td>
                  <td className="mono-num">
                    {run.period_start} – {run.period_end}
                  </td>
                  <td className="mono-num">{run.pay_date}</td>
                  <td className="num-col">{run.paycheck_count}</td>
                  <td className="num-col">{formatCurrency(run.total_gross_cents)}</td>
                  <td className="num-col">{formatCurrency(run.total_net_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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
