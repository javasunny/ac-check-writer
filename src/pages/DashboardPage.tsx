import { useEffect, useState } from "react";
import { getDb } from "../db/client";
import { listPayRuns, type PayRunSummary } from "../db/payroll";
import { listBankAccounts } from "../db/profiles";
import { listChecks } from "../db/register";
import type { BankAccount, CheckRecord, PayerProfile } from "../db/types";
import { formatCurrency } from "../utils/amountToWords";

type TargetNav =
  | "write-check"
  | "register"
  | "payees"
  | "employees"
  | "payroll"
  | "reports"
  | "settings";

interface DashboardPageProps {
  activeProfile: PayerProfile;
  onNavigate: (nav: TargetNav) => void;
}

function currentMonthPrefix(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function currentYearPrefix(): string {
  return String(new Date().getFullYear());
}

export function DashboardPage({ activeProfile, onNavigate }: DashboardPageProps) {
  const [checks, setChecks] = useState<CheckRecord[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [payRuns, setPayRuns] = useState<PayRunSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const db = await getDb();
        const [checkRows, bankRows, runRows] = await Promise.all([
          listChecks(db, { payerProfileId: activeProfile.id }),
          listBankAccounts(db, activeProfile.id),
          activeProfile.type === "company"
            ? listPayRuns(db, activeProfile.id)
            : Promise.resolve([]),
        ]);
        if (!cancelled) {
          setChecks(checkRows);
          setBankAccounts(bankRows);
          setPayRuns(runRows);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeProfile.id, activeProfile.type]);

  const monthPrefix = currentMonthPrefix();
  const yearPrefix = currentYearPrefix();

  const monthChecks = checks.filter(
    (c) => c.status !== "voided" && c.check_date.startsWith(monthPrefix)
  );
  const monthTotalCents = monthChecks.reduce((s, c) => s + c.amount_cents, 0);

  const unclearedChecks = checks.filter((c) => c.status === "printed");
  const unclearedTotalCents = unclearedChecks.reduce((s, c) => s + c.amount_cents, 0);

  const ytdTotalCents = checks
    .filter((c) => c.status !== "voided" && c.check_date.startsWith(yearPrefix))
    .reduce((s, c) => s + c.amount_cents, 0);

  const defaultBank = bankAccounts[0] ?? null;
  const latestPayRun = payRuns[0] ?? null;
  const recentChecks = checks.slice(0, 6);

  return (
    <div className="page-stack">
      <div className="card">
        <div className="card-header-row" style={{ marginBottom: 0 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h1 style={{ margin: 0 }}>{activeProfile.name}</h1>
              <span className={`pill pill-${activeProfile.type}`}>
                {activeProfile.type === "company" ? "Company" : "Personal"}
              </span>
            </div>
            <p className="muted" style={{ marginTop: 4 }}>
              Overview for {monthPrefix} · Shortcuts: <kbd className="kbd-hint kbd-light">⌘N</kbd> Write Check ·{" "}
              <kbd className="kbd-hint kbd-light">⌘,</kbd> Settings
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onNavigate("write-check")}
          >
            + Write Check <kbd className="kbd-hint">⌘N</kbd>
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <button
          type="button"
          className="kpi-card"
          onClick={() => onNavigate("register")}
        >
          <span className="kpi-label">This Month Spending</span>
          <span className="kpi-value mono-num">
            {loading ? "—" : formatCurrency(monthTotalCents)}
          </span>
          <span className="kpi-sub">
            {loading ? "Loading..." : `${monthChecks.length} active check(s)`}
          </span>
        </button>

        <button
          type="button"
          className="kpi-card"
          onClick={() => onNavigate("register")}
        >
          <span className="kpi-label">Uncleared Checks</span>
          <span className="kpi-value mono-num">
            {loading ? "—" : formatCurrency(unclearedTotalCents)}
          </span>
          <span className="kpi-sub">
            {loading ? "Loading..." : `${unclearedChecks.length} awaiting clearance`}
          </span>
        </button>

        <button
          type="button"
          className="kpi-card"
          onClick={() => onNavigate("write-check")}
        >
          <span className="kpi-label">Next Check #</span>
          <span className="kpi-value mono-num">
            {loading ? "—" : defaultBank ? `#${defaultBank.next_check_number}` : "—"}
          </span>
          <span className="kpi-sub">
            {defaultBank ? defaultBank.bank_name : "No bank account"}
          </span>
        </button>

        {activeProfile.type === "company" ? (
          <button
            type="button"
            className="kpi-card"
            onClick={() => onNavigate("payroll")}
          >
            <span className="kpi-label">Latest Pay Run</span>
            <span className="kpi-value mono-num">
              {loading
                ? "—"
                : latestPayRun
                ? formatCurrency(latestPayRun.total_net_cents)
                : "No runs"}
            </span>
            <span className="kpi-sub">
              {latestPayRun
                ? `${latestPayRun.pay_date} · ${latestPayRun.paycheck_count} check(s)`
                : "Start a payroll run"}
            </span>
          </button>
        ) : (
          <button
            type="button"
            className="kpi-card"
            onClick={() => onNavigate("reports")}
          >
            <span className="kpi-label">{yearPrefix} YTD Total</span>
            <span className="kpi-value mono-num">
              {loading ? "—" : formatCurrency(ytdTotalCents)}
            </span>
            <span className="kpi-sub">Non-voided checks</span>
          </button>
        )}
      </div>

      <div className="card">
        <h2 style={{ marginBottom: 10 }}>Quick Actions</h2>
        <div className="quick-actions-row">
          <button
            type="button"
            className="btn"
            onClick={() => onNavigate("write-check")}
          >
            Write Check
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onNavigate("register")}
          >
            Open Check Register
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onNavigate("payees")}
          >
            Manage Payees
          </button>
          {activeProfile.type === "company" && (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => onNavigate("employees")}
              >
                Employees
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => onNavigate("payroll")}
              >
                Run Payroll
              </button>
            </>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => onNavigate("reports")}
          >
            Reports
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onNavigate("settings")}
          >
            Settings
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-header-row">
          <h2>Recent Checks</h2>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => onNavigate("register")}
          >
            View All →
          </button>
        </div>

        {loading ? (
          <p className="muted">Loading recent checks...</p>
        ) : recentChecks.length === 0 ? (
          <div className="empty-state">
            <p>No checks written yet for this profile.</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigate("write-check")}
            >
              Write Your First Check
            </button>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Check #</th>
                  <th>Date</th>
                  <th>Payee</th>
                  <th>Type</th>
                  <th className="num-col">Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {recentChecks.map((c) => (
                  <tr key={c.id} className={c.status === "voided" ? "row-voided" : ""}>
                    <td className="mono-num">
                      <strong>{c.check_number}</strong>
                    </td>
                    <td className="mono-num">{c.check_date}</td>
                    <td>{c.payee_name}</td>
                    <td>
                      <span
                        className={`pill pill-${
                          c.check_type === "payroll" ? "company" : "personal"
                        }`}
                      >
                        {c.check_type}
                      </span>
                    </td>
                    <td className="num-col">{formatCurrency(c.amount_cents)}</td>
                    <td>
                      <span className={`status-pill status-${c.status}`}>
                        {c.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
