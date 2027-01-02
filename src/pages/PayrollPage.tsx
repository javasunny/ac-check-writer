import { useEffect, useRef, useState } from "react";
import { DatePickerInput } from "../components/DatePickerInput";
import { useFeedback } from "../components/FeedbackProvider";
import { PayRunDetailModal } from "../components/PayRunDetailModal";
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
  deletePayrollDraft,
  finalizePayRun,
  getEmployeeYtdSummary,
  getLastEmployeeHoursMap,
  getSsWageBaseForYear,
  listPayRuns,
  loadPayrollDraft,
  savePayrollDraft,
  type EmployeeYtdSummary,
  type LastEmployeeHours,
  type PayRunSummary,
} from "../db/payroll";
import { listDeductionTypes, listEarningTypes } from "../db/payrollTemplates";
import { listBankAccounts } from "../db/profiles";
import { buildCheckRenderSnapshot } from "../db/snapshots";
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
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [restoredDraftAt, setRestoredDraftAt] = useState<string | null>(null);
  const draftLoadedProfileRef = useRef<number | null>(null);
  const latestDraftJsonRef = useRef<string | null>(null);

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

  async function loadInitial(ignoreSavedDraft = false) {
    const db = await getDb();
    const [banks, earns, deds, emps, runs, ssBase, lastHours, savedDraft] =
      await Promise.all([
        listBankAccounts(db, activeProfile.id),
        listEarningTypes(db, activeProfile.id, false),
        listDeductionTypes(db, activeProfile.id, false),
        listEmployees(db, activeProfile.id, true),
        listPayRuns(db, activeProfile.id),
        getSsWageBaseForYear(db, taxYear),
        getLastEmployeeHoursMap(db, activeProfile.id),
        ignoreSavedDraft ? Promise.resolve(null) : loadPayrollDraft(db, activeProfile.id),
      ]);

    setBankAccounts(banks);
    setEarningTypes(earns);
    setDeductionTypes(deds);
    setHistory(runs);
    setSsWageBaseCents(ssBase);
    setLastHoursMap(lastHours);

    type SavedDraftPayload = {
      step?: 1 | 2 | 3 | 4;
      selectedBankId?: number;
      periodStart?: string;
      periodEnd?: string;
      payDate?: string;
      startingCheckNumber?: string;
      layoutKey?: LayoutKey;
      printMode?: PrintMode;
      items?: Array<{
        employeeId: number;
        selected: boolean;
        regularHours: string;
        overtimeHours: string;
        bonusLabel: string;
        bonusAmount: string;
        memo: string;
        deductions: PaycheckDraftDeduction[];
        timecardDays: TimecardDayDraft[];
      }>;
    };

    let parsedDraft: SavedDraftPayload | null = null;
    if (savedDraft?.draft_json) {
      try {
        parsedDraft = JSON.parse(savedDraft.draft_json) as SavedDraftPayload;
      } catch {
        parsedDraft = null;
      }
    }

    const activePeriodStart = parsedDraft?.periodStart || periodStart;
    const activePeriodEnd = parsedDraft?.periodEnd || periodEnd;
    const activePayDate = parsedDraft?.payDate || payDate;
    const activeBank =
      banks.find((b) => b.id === parsedDraft?.selectedBankId) ?? banks[0];

    setSelectedBankId(activeBank?.id ?? 0);
    setStartingCheckNumber(
      parsedDraft?.startingCheckNumber || String(activeBank?.next_check_number ?? 1001)
    );
    if (parsedDraft) {
      setPeriodStart(activePeriodStart);
      setPeriodEnd(activePeriodEnd);
      setPayDate(activePayDate);
      if (parsedDraft.step && [1, 2, 3, 4].includes(parsedDraft.step)) {
        setStep(parsedDraft.step);
      }
      if (parsedDraft.layoutKey && companyLayouts.some((l) => l.key === parsedDraft.layoutKey)) {
        setLayoutKey(parsedDraft.layoutKey);
      }
      if (parsedDraft.printMode === "blank" || parsedDraft.printMode === "preprinted") {
        setPrintMode(parsedDraft.printMode);
      }
      setRestoredDraftAt(savedDraft?.updated_at ?? null);
    } else {
      setRestoredDraftAt(null);
    }

    const draftItemByEmp = new Map(
      (parsedDraft?.items ?? []).map((item) => [item.employeeId, item])
    );

    const periodDates = enumeratePeriodDates(activePeriodStart, activePeriodEnd);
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
      const savedEmp = draftItemByEmp.get(emp.id);
      built.push({
        employee: emp,
        selected: savedEmp ? savedEmp.selected : true,
        regularHours: savedEmp ? savedEmp.regularHours : defaultRegular,
        overtimeHours: savedEmp ? savedEmp.overtimeHours : "0",
        bonusLabel: savedEmp ? savedEmp.bonusLabel : "Bonus",
        bonusAmount: savedEmp ? savedEmp.bonusAmount : "0.00",
        memo: savedEmp ? savedEmp.memo : "",
        deductions: savedEmp?.deductions?.length ? savedEmp.deductions : dedRows,
        ytdBefore: ytd,
        timecardDays:
          savedEmp?.timecardDays?.length
            ? savedEmp.timecardDays
            : periodDates.map(createEmptyTimecardDay),
      });
    }
    setDrafts(built);
    draftLoadedProfileRef.current = activeProfile.id;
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
    draftLoadedProfileRef.current = null;
    latestDraftJsonRef.current = null;
    setRestoredDraftAt(null);
    setSelectedRunId(null);
    setLayoutKey(
      companyLayouts.some((l) => l.key === activeProfile.default_layout)
        ? activeProfile.default_layout
        : "check-top"
    );
    setStep(1);
    void loadInitial();
  }, [activeProfile.id]);

  // Debounced auto-save of payroll wizard draft (only after initial load completes)
  useEffect(() => {
    if (draftLoadedProfileRef.current !== activeProfile.id) return;
    const payload = {
      step,
      selectedBankId,
      periodStart,
      periodEnd,
      payDate,
      startingCheckNumber,
      layoutKey,
      printMode,
      items: drafts.map((d) => ({
        employeeId: d.employee.id,
        selected: d.selected,
        regularHours: d.regularHours,
        overtimeHours: d.overtimeHours,
        bonusLabel: d.bonusLabel,
        bonusAmount: d.bonusAmount,
        memo: d.memo,
        deductions: d.deductions,
        timecardDays: d.timecardDays,
      })),
    };
    const serialized = JSON.stringify(payload);
    latestDraftJsonRef.current = serialized;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const db = await getDb();
          await savePayrollDraft(db, activeProfile.id, serialized);
        } catch {
          // Non-fatal draft auto-save error
        }
      })();
    }, 500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    activeProfile.id,
    step,
    selectedBankId,
    periodStart,
    periodEnd,
    payDate,
    startingCheckNumber,
    layoutKey,
    printMode,
    drafts,
  ]);

  // Flush pending draft on unmount
  useEffect(() => {
    const profileId = activeProfile.id;
    return () => {
      const pending = latestDraftJsonRef.current;
      if (draftLoadedProfileRef.current === profileId && pending) {
        void getDb()
          .then((db) => savePayrollDraft(db, profileId, pending))
          .catch(() => {});
      }
    };
  }, [activeProfile.id]);

  async function handleDiscardDraft() {
    const ok = await confirm({
      title: "Discard Saved Draft",
      message:
        "Clear the saved payroll draft and reset the wizard to a fresh pay run?",
      confirmLabel: "Start Fresh",
      danger: true,
    });
    if (!ok) return;
    try {
      const db = await getDb();
      await deletePayrollDraft(db, activeProfile.id);
      latestDraftJsonRef.current = null;
      draftLoadedProfileRef.current = null;
      setRestoredDraftAt(null);
      setStep(1);
      setPeriodStart(defaultDates.periodStart);
      setPeriodEnd(defaultDates.periodEnd);
      setPayDate(defaultDates.payDate);
      await loadInitial(true);
      toast.success("Started a fresh payroll draft.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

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
      const renderSnapshotJson = buildCheckRenderSnapshot({
        payer: activeProfile,
        bank,
      });
      const result = await finalizePayRun(db, {
        payerProfileId: activeProfile.id,
        bankAccountId: bank.id,
        periodStart,
        periodEnd,
        payDate,
        layoutKey,
        printMode,
        renderSnapshotJson,
        items,
      });
      await deletePayrollDraft(db, activeProfile.id);
      latestDraftJsonRef.current = null;
      draftLoadedProfileRef.current = null;
      setRestoredDraftAt(null);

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
          ein: activeProfile.ein || "",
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
      await loadInitial(true);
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
        {restoredDraftAt && (
          <div className="banner banner-ok" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <span>
              Draft auto-saved ({restoredDraftAt.slice(0, 16)} UTC). Your progress is safe across page switches.
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleDiscardDraft()}
            >
              Start Fresh
            </button>
          </div>
        )}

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
          <p className="muted small" style={{ marginBottom: 10 }}>
            Click a pay run to inspect paychecks, view saved timecards, or reprint the batch.
          </p>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Run #</th>
                  <th>Period</th>
                  <th>Pay Date</th>
                  <th className="num-col">Checks</th>
                  <th className="num-col">Active Gross</th>
                  <th className="num-col">Active Net</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {history.map((run) => (
                  <tr
                    key={run.id}
                    className="row-clickable"
                    onClick={() => setSelectedRunId(run.id)}
                  >
                    <td className="mono-num">#{run.id}</td>
                    <td className="mono-num">
                      {run.period_start} – {run.period_end}
                    </td>
                    <td className="mono-num">{run.pay_date}</td>
                    <td className="num-col">{run.paycheck_count}</td>
                    <td className="num-col">{formatCurrency(run.total_gross_cents)}</td>
                    <td className="num-col">{formatCurrency(run.total_net_cents)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setSelectedRunId(run.id)}
                      >
                        Details
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {selectedRunId !== null && (
        <PayRunDetailModal
          payRunId={selectedRunId}
          activeProfile={activeProfile}
          onClose={() => setSelectedRunId(null)}
        />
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
