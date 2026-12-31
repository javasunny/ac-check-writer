import { useEffect, useRef, useState, type FormEvent } from "react";
import { DatePickerInput } from "../components/DatePickerInput";
import { useFeedback } from "../components/FeedbackProvider";
import { StateSelect } from "../components/StateSelect";
import { getDb } from "../db/client";
import {
  createEmployee,
  employeeFullName,
  listEmployeeDeductionDefaults,
  listEmployeeRateHistory,
  listEmployees,
  listYtdOpeningBalances,
  saveEmployeeDeductionDefault,
  saveYtdOpeningBalance,
  updateEmployee,
  type EmployeeInput,
} from "../db/employees";
import {
  createDeductionType,
  createEarningType,
  listDeductionTypes,
  listEarningTypes,
  toggleDeductionTypeActive,
  toggleEarningTypeActive,
  updateDeductionTypeDefaultRate,
} from "../db/payrollTemplates";
import type {
  CalcMode,
  DeductionCategory,
  DeductionType,
  EarningType,
  Employee,
  EmployeeRateHistory,
  PayFrequency,
  PayType,
  PayerProfile,
} from "../db/types";
import { formatCurrency, parseDollarsToCents } from "../utils/amountToWords";
import { formatSsn, validateSsn } from "../utils/formatters";
import { maskSsn } from "../utils/masking";
import { useEscapeKey } from "../utils/useEscapeKey";
import { useModalAutoFocus } from "../utils/useModalAutoFocus";

interface EmployeesPageProps {
  activeProfile: PayerProfile;
}

interface EmployeeFormState {
  first_name: string;
  last_name: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  zip: string;
  ssn: string;
  pay_frequency: PayFrequency;
  pay_type: PayType;
  hourly_rate: string;
  annual_salary: string;
  overtime_multiplier: string;
  is_active: boolean;
}

const EMPTY_FORM: EmployeeFormState = {
  first_name: "",
  last_name: "",
  address_line1: "",
  address_line2: "",
  city: "",
  state: "",
  zip: "",
  ssn: "",
  pay_frequency: "biweekly",
  pay_type: "hourly",
  hourly_rate: "20.00",
  annual_salary: "52000.00",
  overtime_multiplier: "1.5",
  is_active: true,
};

interface DeductionDefaultDraft {
  deduction_type_id: number;
  is_enabled: boolean;
  calc_mode: CalcMode;
  fixed_amount: string;
  rate_percent: string;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export function EmployeesPage({ activeProfile }: EmployeesPageProps) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [earningTypes, setEarningTypes] = useState<EarningType[]>([]);
  const [deductionTypes, setDeductionTypes] = useState<DeductionType[]>([]);
  const [activeTab, setActiveTab] = useState<"employees" | "templates">("employees");
  const [showEmployeeModal, setShowEmployeeModal] = useState(false);
  const employeeModalRef = useRef<HTMLFormElement>(null);
  useModalAutoFocus(showEmployeeModal, employeeModalRef);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingOriginal, setEditingOriginal] = useState<Employee | null>(null);
  const [rateEffectiveDate, setRateEffectiveDate] = useState<string>(todayIso());
  const [rateChangeReason, setRateChangeReason] = useState<string>("");
  const [form, setForm] = useState<EmployeeFormState>(EMPTY_FORM);
  const [showSsn, setShowSsn] = useState(false);

  const [historyEmpId, setHistoryEmpId] = useState<number | null>(null);
  const [rateHistoryRows, setRateHistoryRows] = useState<EmployeeRateHistory[]>([]);

  const [configEmpId, setConfigEmpId] = useState<number | null>(null);
  const [dedDrafts, setDedDrafts] = useState<DeductionDefaultDraft[]>([]);
  const [ytdYear, setYtdYear] = useState<number>(new Date().getFullYear());
  const [ytdEarnings, setYtdEarnings] = useState<Record<number, string>>({});
  const [ytdDeductions, setYtdDeductions] = useState<Record<number, string>>({});

  const [newEarningName, setNewEarningName] = useState("");
  const [newDedName, setNewDedName] = useState("");
  const [newDedCat, setNewDedCat] = useState<DeductionCategory>("tax");
  const [newDedRate, setNewDedRate] = useState("0");
  const [templateRateDrafts, setTemplateRateDrafts] = useState<Record<number, string>>({});

  const { toast } = useFeedback();
  const [error, setError] = useState<string | null>(null);

  async function reloadAll() {
    const db = await getDb();
    const [emps, earns, deds] = await Promise.all([
      listEmployees(db, activeProfile.id),
      listEarningTypes(db, activeProfile.id, true),
      listDeductionTypes(db, activeProfile.id, true),
    ]);
    setEmployees(emps);
    setEarningTypes(earns);
    setDeductionTypes(deds);
  }

  useEffect(() => {
    void reloadAll();
    setShowEmployeeModal(false);
    setEditingId(null);
    setEditingOriginal(null);
    setHistoryEmpId(null);
    setRateHistoryRows([]);
    setConfigEmpId(null);
    setForm(EMPTY_FORM);
  }, [activeProfile.id]);

  useEscapeKey(showEmployeeModal, closeEmployeeModal);
  useEscapeKey(configEmpId !== null, () => setConfigEmpId(null));
  useEscapeKey(historyEmpId !== null, () => setHistoryEmpId(null));

  async function openRateHistory(empId: number) {
    setError(null);
    const db = await getDb();
    const rows = await listEmployeeRateHistory(db, empId);
    setRateHistoryRows(rows);
    setHistoryEmpId(empId);
  }

  async function loadEmployeeConfig(empId: number, year = ytdYear) {
    setConfigEmpId(empId);
    setError(null);
    const db = await getDb();
    const [defaults, openings, deds] = await Promise.all([
      listEmployeeDeductionDefaults(db, empId),
      listYtdOpeningBalances(db, empId, year),
      listDeductionTypes(db, activeProfile.id, false),
    ]);

    setDedDrafts(
      deds.map((dt) => {
        const existing = defaults.find((d) => d.deduction_type_id === dt.id);
        return {
          deduction_type_id: dt.id,
          is_enabled: existing ? existing.is_enabled === 1 : false,
          calc_mode:
            existing?.calc_mode ?? (dt.default_rate_bp > 0 ? "percent" : "fixed"),
          fixed_amount: existing
            ? (existing.fixed_amount_cents / 100).toFixed(2)
            : "0.00",
          rate_percent: existing
            ? (existing.rate_bp / 100).toFixed(2)
            : (dt.default_rate_bp / 100).toFixed(2),
        };
      })
    );

    const eMap: Record<number, string> = {};
    const dMap: Record<number, string> = {};
    for (const o of openings) {
      if (o.item_kind === "earning") {
        eMap[o.item_type_id] = (o.amount_cents / 100).toFixed(2);
      } else {
        dMap[o.item_type_id] = (o.amount_cents / 100).toFixed(2);
      }
    }
    setYtdEarnings(eMap);
    setYtdDeductions(dMap);
  }

  async function handleSaveEmployee(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!form.first_name.trim() || !form.last_name.trim()) {
      setError("First name and last name are required.");
      return;
    }
    const ssnCheck = validateSsn(form.ssn);
    if (!ssnCheck.valid) {
      setError(ssnCheck.message ?? "Invalid SSN.");
      return;
    }
    const hourlyCents = parseDollarsToCents(form.hourly_rate) ?? 0;
    const salaryCents = parseDollarsToCents(form.annual_salary) ?? 0;
    const otMult = Number.parseFloat(form.overtime_multiplier);
    const otBp = Number.isFinite(otMult) && otMult >= 1 ? Math.round(otMult * 10000) : 15000;

    const payload: EmployeeInput = {
      first_name: form.first_name,
      last_name: form.last_name,
      address_line1: form.address_line1,
      address_line2: form.address_line2,
      city: form.city,
      state: form.state,
      zip: form.zip,
      ssn: form.ssn,
      pay_frequency: form.pay_frequency,
      pay_type: form.pay_type,
      hourly_rate_cents: hourlyCents,
      annual_salary_cents: salaryCents,
      overtime_multiplier_bp: otBp,
      is_active: form.is_active ? 1 : 0,
    };

    try {
      const db = await getDb();
      if (editingId === null) {
        await createEmployee(db, activeProfile.id, payload, {
          effectiveDate: rateEffectiveDate,
          reason: rateChangeReason.trim() || "Initial rate",
        });
        toast.success(`Added employee ${form.first_name} ${form.last_name}.`);
      } else {
        await updateEmployee(db, editingId, payload, {
          effectiveDate: rateEffectiveDate,
          reason: rateChangeReason.trim(),
        });
        toast.success(`Updated employee ${form.first_name} ${form.last_name}.`);
      }
      await reloadAll();
      setShowEmployeeModal(false);
      setEditingId(null);
      setEditingOriginal(null);
      setRateChangeReason("");
      setForm(EMPTY_FORM);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function openNewEmployeeModal() {
    setError(null);
    setEditingId(null);
    setEditingOriginal(null);
    setRateEffectiveDate(todayIso());
    setRateChangeReason("");
    setShowSsn(false);
    setForm(EMPTY_FORM);
    setShowEmployeeModal(true);
  }

  function closeEmployeeModal() {
    setShowEmployeeModal(false);
    setEditingId(null);
    setEditingOriginal(null);
    setRateChangeReason("");
    setForm(EMPTY_FORM);
    setError(null);
  }

  function startEdit(emp: Employee) {
    setError(null);
    setEditingId(emp.id);
    setEditingOriginal(emp);
    setRateEffectiveDate(todayIso());
    setRateChangeReason("");
    setShowSsn(false);
    setForm({
      first_name: emp.first_name,
      last_name: emp.last_name,
      address_line1: emp.address_line1,
      address_line2: emp.address_line2,
      city: emp.city,
      state: emp.state,
      zip: emp.zip,
      ssn: formatSsn(emp.ssn),
      pay_frequency: emp.pay_frequency,
      pay_type: emp.pay_type,
      hourly_rate: (emp.hourly_rate_cents / 100).toFixed(2),
      annual_salary: (emp.annual_salary_cents / 100).toFixed(2),
      overtime_multiplier: (emp.overtime_multiplier_bp / 10000).toFixed(2),
      is_active: emp.is_active === 1,
    });
    setShowEmployeeModal(true);
  }

  async function handleSaveDeductionDefaults() {
    if (!configEmpId) return;
    setError(null);
    try {
      const db = await getDb();
      for (const draft of dedDrafts) {
        const fixedCents = parseDollarsToCents(draft.fixed_amount) ?? 0;
        const pct = Number.parseFloat(draft.rate_percent);
        const rateBp = Number.isFinite(pct) && pct >= 0 ? Math.round(pct * 100) : 0;
        await saveEmployeeDeductionDefault(db, configEmpId, {
          deduction_type_id: draft.deduction_type_id,
          calc_mode: draft.calc_mode,
          fixed_amount_cents: fixedCents,
          rate_bp: rateBp,
          is_enabled: draft.is_enabled ? 1 : 0,
        });
      }
      toast.success("Saved default deduction settings.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function applyStatutoryFica() {
    setDedDrafts((prev) =>
      prev.map((d) => {
        const dt = deductionTypes.find((t) => t.id === d.deduction_type_id);
        if (dt && dt.default_rate_bp > 0) {
          return {
            ...d,
            is_enabled: true,
            calc_mode: "percent",
            rate_percent: (dt.default_rate_bp / 100).toFixed(2),
          };
        }
        if (dt?.code === "SS_TAX") {
          return { ...d, is_enabled: true, calc_mode: "percent", rate_percent: "6.20" };
        }
        if (dt?.code === "MEDICARE") {
          return { ...d, is_enabled: true, calc_mode: "percent", rate_percent: "1.45" };
        }
        return d;
      })
    );
  }

  async function saveTemplateDefaultRate(dt: DeductionType, rawValue: string) {
    const cleaned = rawValue.trim();
    const parsed = cleaned === "" ? 0 : Number.parseFloat(cleaned);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      toast.error("Default rate must be between 0% and 100%.");
      setTemplateRateDrafts((prev) => ({
        ...prev,
        [dt.id]: (dt.default_rate_bp / 100).toFixed(2),
      }));
      return;
    }
    const nextBp = Math.round(parsed * 100);
    if (nextBp === dt.default_rate_bp) {
      setTemplateRateDrafts((prev) => ({
        ...prev,
        [dt.id]: (dt.default_rate_bp / 100).toFixed(2),
      }));
      return;
    }
    try {
      const db = await getDb();
      await updateDeductionTypeDefaultRate(db, dt.id, nextBp);
      setTemplateRateDrafts((prev) => ({
        ...prev,
        [dt.id]: (nextBp / 100).toFixed(2),
      }));
      await reloadAll();
      toast.success(`Updated default rate for ${dt.name} to ${(nextBp / 100).toFixed(2)}%.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleSaveOpeningYtd() {
    if (!configEmpId) return;
    setError(null);
    try {
      const db = await getDb();
      for (const et of earningTypes.filter((t) => t.is_active === 1)) {
        const cents = parseDollarsToCents(ytdEarnings[et.id] ?? "0") ?? 0;
        await saveYtdOpeningBalance(db, {
          employee_id: configEmpId,
          tax_year: ytdYear,
          item_kind: "earning",
          item_type_id: et.id,
          amount_cents: cents,
        });
      }
      for (const dt of deductionTypes.filter((t) => t.is_active === 1)) {
        const cents = parseDollarsToCents(ytdDeductions[dt.id] ?? "0") ?? 0;
        await saveYtdOpeningBalance(db, {
          employee_id: configEmpId,
          tax_year: ytdYear,
          item_kind: "deduction",
          item_type_id: dt.id,
          amount_cents: cents,
        });
      }
      toast.success(`Saved opening YTD balances for ${ytdYear}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleAddEarningType() {
    if (!newEarningName.trim()) return;
    try {
      const db = await getDb();
      await createEarningType(db, activeProfile.id, newEarningName);
      setNewEarningName("");
      await reloadAll();
      toast.success("Added custom earning type.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleAddDeductionType() {
    if (!newDedName.trim()) return;
    try {
      const db = await getDb();
      const rate = Number.parseFloat(newDedRate);
      await createDeductionType(db, activeProfile.id, {
        name: newDedName,
        category: newDedCat,
        default_rate_bp: Number.isFinite(rate) && rate >= 0 ? Math.round(rate * 100) : 0,
      });
      setNewDedName("");
      setNewDedRate("0");
      await reloadAll();
      if (configEmpId) {
        await loadEmployeeConfig(configEmpId);
      }
      toast.success("Added custom deduction template.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const configEmployee = employees.find((e) => e.id === configEmpId) ?? null;
  const historyEmployee = employees.find((e) => e.id === historyEmpId) ?? null;
  const ssnStatus = form.ssn.trim() ? validateSsn(form.ssn) : null;

  const draftHourlyCents = Math.max(0, Math.round(parseDollarsToCents(form.hourly_rate) ?? 0));
  const draftSalaryCents = Math.max(0, Math.round(parseDollarsToCents(form.annual_salary) ?? 0));
  const parsedOtMult = Number.parseFloat(form.overtime_multiplier);
  const draftOtBp =
    Number.isFinite(parsedOtMult) && parsedOtMult >= 1
      ? Math.round(parsedOtMult * 10000)
      : 15000;
  const hasPayChanged =
    editingOriginal !== null &&
    (editingOriginal.pay_type !== form.pay_type ||
      editingOriginal.pay_frequency !== form.pay_frequency ||
      editingOriginal.hourly_rate_cents !== draftHourlyCents ||
      editingOriginal.annual_salary_cents !== draftSalaryCents ||
      editingOriginal.overtime_multiplier_bp !== draftOtBp);

  return (
    <div className="page-stack">
      <div className="card">
        <div className="card-header-row">
          <div>
            <h1>Employees ({employees.length})</h1>
            <p className="muted">
              Manage employees and payroll templates for{" "}
              <strong>{activeProfile.name}</strong>.
            </p>
          </div>
          {activeTab === "employees" && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={openNewEmployeeModal}
            >
              + Add Employee
            </button>
          )}
        </div>

        {error && !showEmployeeModal && !configEmployee && !historyEmployee && (
          <div className="banner banner-error">{error}</div>
        )}

        <div className="tabs">
          <button
            type="button"
            className={`tab-btn ${activeTab === "employees" ? "active" : ""}`}
            onClick={() => setActiveTab("employees")}
          >
            Employees ({employees.length})
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "templates" ? "active" : ""}`}
            onClick={() => setActiveTab("templates")}
          >
            Earning &amp; Deduction Templates
          </button>
        </div>

        {activeTab === "employees" ? (
          employees.length === 0 ? (
            <div className="empty-state">
              <p>No employees added yet.</p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={openNewEmployeeModal}
              >
                + Add First Employee
              </button>
            </div>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>SSN</th>
                    <th>Pay Type</th>
                    <th>Frequency</th>
                    <th className="num-col">Rate / Salary</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {employees.map((emp) => (
                    <tr
                      key={emp.id}
                      className={configEmpId === emp.id ? "row-selected" : ""}
                    >
                      <td>
                        <strong>{employeeFullName(emp)}</strong>
                      </td>
                      <td className="mono-num">{maskSsn(emp.ssn) || "—"}</td>
                      <td>{emp.pay_type}</td>
                      <td>{emp.pay_frequency}</td>
                      <td className="num-col">
                        {emp.pay_type === "hourly"
                          ? `${formatCurrency(emp.hourly_rate_cents)}/hr`
                          : `${formatCurrency(emp.annual_salary_cents)}/yr`}
                      </td>
                      <td>{emp.is_active ? "Active" : "Inactive"}</td>
                      <td>
                        <div className="button-group">
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => startEdit(emp)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void openRateHistory(emp.id)}
                          >
                            Rate History
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void loadEmployeeConfig(emp.id)}
                          >
                            Deductions &amp; YTD
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <div className="two-col">
            <div>
              <h3>Earning Types</h3>
              <ul className="template-list">
                {earningTypes.map((et) => (
                  <li key={et.id}>
                    <span>
                      {et.name}{" "}
                      {et.is_system === 1 && <span className="badge">System</span>}
                    </span>
                    {et.is_system === 0 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={async () => {
                          const db = await getDb();
                          await toggleEarningTypeActive(db, et.id, et.is_active === 0);
                          await reloadAll();
                        }}
                      >
                        {et.is_active ? "Disable" : "Enable"}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <div className="input-with-btn">
                <input
                  type="text"
                  placeholder="e.g. Bonus, Commission, Tips"
                  value={newEarningName}
                  onChange={(e) => setNewEarningName(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleAddEarningType()}
                >
                  Add
                </button>
              </div>
            </div>

            <div>
              <h3>Deduction Templates</h3>
              <p className="muted small" style={{ marginBottom: 8 }}>
                Edit company default rates (%) or hide unused items from Payroll.
              </p>
              <ul className="template-list">
                {deductionTypes.map((dt) => {
                  const rateVal =
                    templateRateDrafts[dt.id] ?? (dt.default_rate_bp / 100).toFixed(2);
                  return (
                    <li
                      key={dt.id}
                      className={dt.is_active === 0 ? "template-item-inactive" : ""}
                    >
                      <span className="template-item-label">
                        <strong>{dt.name}</strong>{" "}
                        <span className="muted small">({dt.category})</span>{" "}
                        {dt.is_system === 1 && <span className="badge">System</span>}
                        {dt.is_active === 0 && (
                          <span className="badge badge-muted">Hidden</span>
                        )}
                      </span>
                      <div className="template-row-controls">
                        <label className="template-rate-wrap" title={`Default rate (%) for ${dt.name}`}>
                          <input
                            type="text"
                            inputMode="decimal"
                            className="template-rate-input"
                            aria-label={`Default rate for ${dt.name}`}
                            value={rateVal}
                            onChange={(e) =>
                              setTemplateRateDrafts((prev) => ({
                                ...prev,
                                [dt.id]: e.target.value,
                              }))
                            }
                            onBlur={(e) => void saveTemplateDefaultRate(dt, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void saveTemplateDefaultRate(dt, e.currentTarget.value);
                                e.currentTarget.blur();
                              }
                            }}
                          />
                          <span className="muted small">%</span>
                        </label>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={async () => {
                            const db = await getDb();
                            await toggleDeductionTypeActive(db, dt.id, dt.is_active === 0);
                            await reloadAll();
                          }}
                        >
                          {dt.is_active ? "Hide" : "Show"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div
                className="form-grid"
                style={{ gridTemplateColumns: "1fr 110px 80px auto", alignItems: "end" }}
              >
                <div className="field">
                  <input
                    type="text"
                    placeholder="Deduction name"
                    value={newDedName}
                    onChange={(e) => setNewDedName(e.target.value)}
                  />
                </div>
                <div className="field">
                  <select
                    value={newDedCat}
                    onChange={(e) =>
                      setNewDedCat(e.target.value as DeductionCategory)
                    }
                  >
                    <option value="tax">Tax</option>
                    <option value="pretax">Pre-tax</option>
                    <option value="posttax">Post-tax</option>
                  </select>
                </div>
                <div className="field">
                  <input
                    type="text"
                    placeholder="Rate %"
                    value={newDedRate}
                    onChange={(e) => setNewDedRate(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="btn"
                  style={{ height: "var(--control-height)" }}
                  onClick={() => void handleAddDeductionType()}
                >
                  Add
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {showEmployeeModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={editingId === null ? "Add Employee" : "Edit Employee"}
        >
          <form
            ref={employeeModalRef}
            className="modal-panel modal-form"
            onSubmit={(e) => void handleSaveEmployee(e)}
          >
            <div className="modal-header">
              <div>
                <h2>{editingId === null ? "Add Employee" : "Edit Employee"}</h2>
                <p className="muted small">
                  SSN is masked in lists. Updating wage applies to future pay runs
                  only.
                </p>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Close"
                onClick={closeEmployeeModal}
              >
                ×
              </button>
            </div>

            {error && <div className="banner banner-error">{error}</div>}

            <div className="modal-body-scroll">
              <div className="form-grid-12">
                <label className="field col-4">
                  <span>First Name *</span>
                  <input
                    type="text"
                    value={form.first_name}
                    onChange={(e) =>
                      setForm({ ...form, first_name: e.target.value })
                    }
                    required
                  />
                </label>
                <label className="field col-4">
                  <span>Last Name *</span>
                  <input
                    type="text"
                    value={form.last_name}
                    onChange={(e) =>
                      setForm({ ...form, last_name: e.target.value })
                    }
                    required
                  />
                </label>
                <label className="field col-4">
                  <span>SSN</span>
                  <div className="input-with-icon">
                    <input
                      type={showSsn ? "text" : "password"}
                      inputMode="numeric"
                      maxLength={11}
                      value={form.ssn}
                      onChange={(e) =>
                        setForm({ ...form, ssn: formatSsn(e.target.value) })
                      }
                      placeholder="123-45-6789"
                    />
                    <button
                      type="button"
                      className="input-icon-btn"
                      aria-label={showSsn ? "Hide SSN" : "Show SSN"}
                      title={showSsn ? "Hide SSN" : "Show SSN"}
                      onClick={() => setShowSsn((v) => !v)}
                    >
                      {showSsn ? (
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M10.585 10.587a2 2 0 0 0 2.829 2.828" />
                          <path d="M16.681 16.673A8.717 8.717 0 0 1 12 18c-4.418 0-8.113-2.62-9.5-6a10.422 10.422 0 0 1 3.745-4.462" />
                          <path d="M9.88 5.24A9.254 9.254 0 0 1 12 5c4.418 0 8.113 2.62 9.5 6a10.415 10.415 0 0 1-2.163 3.247" />
                          <path d="M3 3l18 18" />
                        </svg>
                      ) : (
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M2.5 12C3.887 8.62 7.582 6 12 6s8.113 2.62 9.5 6c-1.387 3.38-5.082 6-9.5 6s-8.113-2.62-9.5-6Z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>
                  {ssnStatus && (
                    <small className={ssnStatus.valid ? "text-ok" : "text-error"}>
                      {ssnStatus.message}
                    </small>
                  )}
                </label>

                <label className="field col-12">
                  <span>Address</span>
                  <input
                    type="text"
                    value={form.address_line1}
                    onChange={(e) =>
                      setForm({ ...form, address_line1: e.target.value })
                    }
                  />
                </label>
                <label className="field col-5">
                  <span>City</span>
                  <input
                    type="text"
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                  />
                </label>
                <label className="field col-3">
                  <span>State</span>
                  <StateSelect
                    value={form.state}
                    onChange={(code) => setForm({ ...form, state: code })}
                  />
                </label>
                <label className="field col-4">
                  <span>ZIP</span>
                  <input
                    type="text"
                    value={form.zip}
                    onChange={(e) => setForm({ ...form, zip: e.target.value })}
                  />
                </label>

                {form.pay_type === "hourly" ? (
                  <>
                    <label className="field col-3">
                      <span>Pay Frequency</span>
                      <select
                        value={form.pay_frequency}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            pay_frequency: e.target.value as PayFrequency,
                          })
                        }
                      >
                        <option value="weekly">Weekly (52/yr)</option>
                        <option value="biweekly">Biweekly (26/yr)</option>
                        <option value="semimonthly">Semimonthly (24/yr)</option>
                        <option value="monthly">Monthly (12/yr)</option>
                      </select>
                    </label>
                    <label className="field col-3">
                      <span>Pay Type</span>
                      <select
                        value={form.pay_type}
                        onChange={(e) =>
                          setForm({ ...form, pay_type: e.target.value as PayType })
                        }
                      >
                        <option value="hourly">Hourly</option>
                        <option value="salary">Salary</option>
                      </select>
                    </label>
                    <label className="field col-3">
                      <span>Hourly Rate ($)</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={form.hourly_rate}
                        onChange={(e) =>
                          setForm({ ...form, hourly_rate: e.target.value })
                        }
                      />
                    </label>
                    <label className="field col-3">
                      <span>OT Multiplier</span>
                      <input
                        type="number"
                        step="0.1"
                        min="1"
                        value={form.overtime_multiplier}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            overtime_multiplier: e.target.value,
                          })
                        }
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label className="field col-4">
                      <span>Pay Frequency</span>
                      <select
                        value={form.pay_frequency}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            pay_frequency: e.target.value as PayFrequency,
                          })
                        }
                      >
                        <option value="weekly">Weekly (52/yr)</option>
                        <option value="biweekly">Biweekly (26/yr)</option>
                        <option value="semimonthly">Semimonthly (24/yr)</option>
                        <option value="monthly">Monthly (12/yr)</option>
                      </select>
                    </label>
                    <label className="field col-3">
                      <span>Pay Type</span>
                      <select
                        value={form.pay_type}
                        onChange={(e) =>
                          setForm({ ...form, pay_type: e.target.value as PayType })
                        }
                      >
                        <option value="hourly">Hourly</option>
                        <option value="salary">Salary</option>
                      </select>
                    </label>
                    <label className="field col-5">
                      <span>Annual Salary ($)</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={form.annual_salary}
                        onChange={(e) =>
                          setForm({ ...form, annual_salary: e.target.value })
                        }
                      />
                    </label>
                  </>
                )}

                <label className="checkbox-row col-12">
                  <input
                    type="checkbox"
                    checked={form.is_active}
                    onChange={(e) =>
                      setForm({ ...form, is_active: e.target.checked })
                    }
                  />
                  <span>Active employee</span>
                </label>

                {hasPayChanged && (
                  <>
                    <div className="field col-12">
                      <hr className="divider" style={{ margin: "6px 0 8px" }} />
                      <div className="banner banner-warn" style={{ marginBottom: 4 }}>
                        Pay rate changed — a new entry will be recorded in Rate
                        History. Historical paychecks will not be altered.
                      </div>
                    </div>
                    <label className="field col-4">
                      <span>Effective Date</span>
                      <DatePickerInput
                        value={rateEffectiveDate}
                        onChange={setRateEffectiveDate}
                        ariaLabel="Rate Change Effective Date"
                      />
                    </label>
                    <label className="field col-8">
                      <span>Change Reason</span>
                      <input
                        type="text"
                        value={rateChangeReason}
                        onChange={(e) => setRateChangeReason(e.target.value)}
                        placeholder="e.g. Annual raise, Promotion"
                      />
                    </label>
                  </>
                )}
              </div>
            </div>

            <div className="form-actions modal-footer-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={closeEmployeeModal}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                {editingId === null ? "Add Employee" : "Save Employee"}
              </button>
            </div>
          </form>
        </div>
      )}

      {configEmployee && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Employee Deductions and YTD"
        >
          <div className="modal-panel modal-form modal-form-wide">
            <div className="modal-header">
              <div>
                <h2>
                  Defaults &amp; Opening YTD: {employeeFullName(configEmployee)}
                </h2>
                <p className="muted small">
                  Configure pre-filled deductions and opening year-to-date totals.
                </p>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Close"
                onClick={() => setConfigEmpId(null)}
              >
                ×
              </button>
            </div>

            {error && <div className="banner banner-error">{error}</div>}

            <div className="modal-body-scroll">
              <div className="card-header-row">
                <h3>Default Deductions</h3>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={applyStatutoryFica}
                >
                  Apply Company Default Rates
                </button>
              </div>

              <table className="data-table">
                <thead>
                  <tr>
                    <th>Enable</th>
                    <th>Deduction</th>
                    <th>Mode</th>
                    <th>Fixed ($) / Percent (%)</th>
                  </tr>
                </thead>
                <tbody>
                  {dedDrafts.map((draft, idx) => {
                    const dt = deductionTypes.find(
                      (t) => t.id === draft.deduction_type_id
                    );
                    if (!dt) return null;
                    return (
                      <tr key={dt.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Enable ${dt.name}`}
                            checked={draft.is_enabled}
                            onChange={(e) =>
                              setDedDrafts((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? { ...row, is_enabled: e.target.checked }
                                    : row
                                )
                              )
                            }
                          />
                        </td>
                        <td>{dt.name}</td>
                        <td>
                          <select
                            value={draft.calc_mode}
                            onChange={(e) =>
                              setDedDrafts((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        calc_mode: e.target.value as CalcMode,
                                      }
                                    : row
                                )
                              )
                            }
                          >
                            <option value="fixed">Fixed ($)</option>
                            <option value="percent">% of Gross</option>
                          </select>
                        </td>
                        <td>
                          {draft.calc_mode === "fixed" ? (
                            <input
                              type="text"
                              value={draft.fixed_amount}
                              onChange={(e) =>
                                setDedDrafts((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, fixed_amount: e.target.value }
                                      : row
                                  )
                                )
                              }
                            />
                          ) : (
                            <input
                              type="text"
                              value={draft.rate_percent}
                              onChange={(e) =>
                                setDedDrafts((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, rate_percent: e.target.value }
                                      : row
                                  )
                                )
                              }
                            />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="form-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleSaveDeductionDefaults()}
                >
                  Save Default Deductions
                </button>
              </div>

              <hr className="divider" />
              <div className="card-header-row">
                <h3>Opening YTD Balances</h3>
                <label className="inline-label">
                  Tax Year:{" "}
                  <input
                    type="number"
                    className="year-input"
                    value={ytdYear}
                    onChange={(e) => {
                      const y =
                        Number.parseInt(e.target.value, 10) ||
                        new Date().getFullYear();
                      setYtdYear(y);
                      void loadEmployeeConfig(configEmployee.id, y);
                    }}
                  />
                </label>
              </div>
              <div className="form-grid">
                {earningTypes
                  .filter((t) => t.is_active === 1)
                  .map((et) => (
                    <label key={`e-${et.id}`} className="field">
                      <span>Earning YTD: {et.name} ($)</span>
                      <input
                        type="text"
                        value={ytdEarnings[et.id] ?? "0.00"}
                        onChange={(e) =>
                          setYtdEarnings((prev) => ({
                            ...prev,
                            [et.id]: e.target.value,
                          }))
                        }
                      />
                    </label>
                  ))}
                {deductionTypes
                  .filter((t) => t.is_active === 1)
                  .map((dt) => (
                    <label key={`d-${dt.id}`} className="field">
                      <span>Deduction YTD: {dt.name} ($)</span>
                      <input
                        type="text"
                        value={ytdDeductions[dt.id] ?? "0.00"}
                        onChange={(e) =>
                          setYtdDeductions((prev) => ({
                            ...prev,
                            [dt.id]: e.target.value,
                          }))
                        }
                      />
                    </label>
                  ))}
              </div>
              <div className="form-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleSaveOpeningYtd()}
                >
                  Save Opening YTD
                </button>
              </div>
            </div>

            <div className="form-actions modal-footer-actions">
              <button
                type="button"
                className="btn"
                onClick={() => setConfigEmpId(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {historyEmployee && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Employee Rate History"
        >
          <div className="modal-panel modal-form modal-form-wide">
            <div className="modal-header">
              <div>
                <h2>Pay Rate History: {employeeFullName(historyEmployee)}</h2>
                <p className="muted small">
                  Every initial rate and subsequent pay change is logged here.
                </p>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Close"
                onClick={() => setHistoryEmpId(null)}
              >
                ×
              </button>
            </div>

            <div className="modal-body-scroll">
              {rateHistoryRows.length === 0 ? (
                <p className="muted">
                  No rate history entries recorded yet for this employee.
                </p>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Effective Date</th>
                      <th>Pay Type</th>
                      <th>Frequency</th>
                      <th className="num-col">Rate / Salary</th>
                      <th className="num-col">OT Multiplier</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rateHistoryRows.map((row) => (
                      <tr key={row.id}>
                        <td className="mono-num">{row.effective_date}</td>
                        <td>{row.pay_type}</td>
                        <td>{row.pay_frequency}</td>
                        <td className="num-col">
                          {row.pay_type === "hourly"
                            ? `${formatCurrency(row.hourly_rate_cents)}/hr`
                            : `${formatCurrency(row.annual_salary_cents)}/yr`}
                        </td>
                        <td className="num-col">
                          {row.pay_type === "hourly"
                            ? `${(row.overtime_multiplier_bp / 10000).toFixed(2)}x`
                            : "—"}
                        </td>
                        <td>{row.reason || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="form-actions modal-footer-actions">
              <button
                type="button"
                className="btn"
                onClick={() => setHistoryEmpId(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
