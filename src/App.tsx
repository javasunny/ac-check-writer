import { useCallback, useEffect, useState, type ComponentType } from "react";
import { useFeedback } from "./components/FeedbackProvider";
import {
  AppLogo,
  IconEmployees,
  IconPayees,
  IconPayroll,
  IconRegister,
  IconReports,
  IconSettings,
  IconWriteCheck,
} from "./components/Icons";
import { UpdateBanner } from "./components/UpdateBanner";
import { runAutoBackupOnStartup } from "./db/backup";
import { getDb, isTauriRuntime } from "./db/client";
import { listPayerProfiles } from "./db/profiles";
import type { PayerProfile } from "./db/types";
import { EmployeesPage } from "./pages/EmployeesPage";
import { PayeesPage } from "./pages/PayeesPage";
import { PayrollPage } from "./pages/PayrollPage";
import { RegisterPage } from "./pages/RegisterPage";
import { ReportsPage } from "./pages/ReportsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { WriteCheckPage, type DuplicateCheckDraft } from "./pages/WriteCheckPage";

type NavKey =
  | "write-check"
  | "register"
  | "payees"
  | "employees"
  | "payroll"
  | "reports"
  | "settings";

interface NavItem {
  key: NavKey;
  label: string;
  icon: ComponentType<{ className?: string }>;
  companyOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { key: "write-check", label: "Write Check", icon: IconWriteCheck },
  { key: "register", label: "Check Register", icon: IconRegister },
  { key: "payees", label: "Payees", icon: IconPayees },
  { key: "employees", label: "Employees", icon: IconEmployees, companyOnly: true },
  { key: "payroll", label: "Payroll", icon: IconPayroll, companyOnly: true },
  { key: "reports", label: "Reports", icon: IconReports },
  { key: "settings", label: "Settings", icon: IconSettings },
];

export function App() {
  const { confirm } = useFeedback();
  const [activeNav, setActiveNav] = useState<NavKey>("write-check");
  const [profiles, setProfiles] = useState<PayerProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [duplicateDraft, setDuplicateDraft] = useState<DuplicateCheckDraft | null>(null);
  const [hasUnsavedWriteCheck, setHasUnsavedWriteCheck] = useState(false);

  const confirmLeaveWriteCheck = useCallback(async (): Promise<boolean> => {
    if (activeNav !== "write-check" || !hasUnsavedWriteCheck) {
      return true;
    }
    return confirm({
      title: "Unsaved Check Draft",
      message:
        "You have an unsaved check in progress. Switching away will discard what you entered.",
      confirmLabel: "Discard & Continue",
      cancelLabel: "Stay",
      danger: true,
    });
  }, [activeNav, hasUnsavedWriteCheck, confirm]);

  const handleNavigate = useCallback(
    async (nextNav: NavKey) => {
      if (nextNav === activeNav) return;
      const ok = await confirmLeaveWriteCheck();
      if (!ok) return;
      setActiveNav(nextNav);
    },
    [activeNav, confirmLeaveWriteCheck]
  );

  const handleSwitchProfile = useCallback(
    async (nextProfileId: number) => {
      if (nextProfileId === activeProfileId) return;
      const ok = await confirmLeaveWriteCheck();
      if (!ok) return;
      setActiveProfileId(nextProfileId);
    },
    [activeProfileId, confirmLeaveWriteCheck]
  );

  const loadProfiles = useCallback(async (selectProfileId?: number) => {
    try {
      const db = await getDb();
      const rows = await listPayerProfiles(db);
      setProfiles(rows);
      setDbError(null);

      setActiveProfileId((prev) => {
        if (selectProfileId && rows.some((r) => r.id === selectProfileId)) {
          return selectProfileId;
        }
        if (prev && rows.some((r) => r.id === prev)) {
          return prev;
        }
        return rows[0]?.id ?? null;
      });
    } catch (err) {
      setDbError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    async function boot() {
      await loadProfiles();
      if (isTauriRuntime()) {
        try {
          const db = await getDb();
          await runAutoBackupOnStartup(db);
        } catch {
          // Non-fatal backup error
        }
      }
    }
    void boot();
  }, [loadProfiles]);

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? null;

  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (item.companyOnly) {
      return activeProfile?.type === "company";
    }
    return true;
  });

  useEffect(() => {
    if (
      activeProfile?.type === "personal" &&
      (activeNav === "employees" || activeNav === "payroll")
    ) {
      setActiveNav("write-check");
    }
  }, [activeProfile?.type, activeNav]);

  useEffect(() => {
    function handleGlobalShortcut(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === "n") {
        e.preventDefault();
        void handleNavigate("write-check");
      } else if (e.key === ",") {
        e.preventDefault();
        void handleNavigate("settings");
      }
    }
    window.addEventListener("keydown", handleGlobalShortcut);
    return () => window.removeEventListener("keydown", handleGlobalShortcut);
  }, [handleNavigate]);

  function renderMainContent() {
    if (loading) {
      return (
        <div className="card">
          <p className="muted">Loading workspace...</p>
        </div>
      );
    }

    if (dbError) {
      return (
        <div className="card">
          <h1>Database Error</h1>
          <p className="status-error">{dbError}</p>
        </div>
      );
    }

    if (activeNav === "settings") {
      return (
        <SettingsPage
          profiles={profiles}
          activeProfile={activeProfile}
          onProfilesChanged={loadProfiles}
        />
      );
    }

    if (!activeProfile) {
      return (
        <div className="card">
          <h1>Welcome to AC Check Writer</h1>
          <p className="muted">
            Create your first Company or Personal payer profile and bank account
            in Settings to start writing checks.
          </p>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setActiveNav("settings")}
            >
              Set Up First Profile
            </button>
          </div>
        </div>
      );
    }

    switch (activeNav) {
      case "write-check":
        return (
          <WriteCheckPage
            activeProfile={activeProfile}
            initialDraft={duplicateDraft}
            onDraftConsumed={() => setDuplicateDraft(null)}
            onDirtyChange={setHasUnsavedWriteCheck}
          />
        );
      case "payees":
        return <PayeesPage activeProfile={activeProfile} />;
      case "employees":
        return <EmployeesPage activeProfile={activeProfile} />;
      case "payroll":
        return <PayrollPage activeProfile={activeProfile} />;
      case "register":
        return (
          <RegisterPage
            activeProfile={activeProfile}
            onDuplicateCheck={(draft) => {
              setDuplicateDraft(draft);
              setActiveNav("write-check");
            }}
          />
        );
      case "reports":
        return <ReportsPage activeProfile={activeProfile} />;
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <AppLogo size={28} />
          <span className="brand-title">AC Check Writer</span>
          {!isTauriRuntime() && (
            <span className="runtime-chip">Browser SQLite</span>
          )}
        </div>

        <div className="profile-switcher">
          <span className="profile-label">Profile:</span>
          {profiles.length === 0 ? (
            <button
              type="button"
              className="profile-button"
              onClick={() => setActiveNav("settings")}
            >
              + Add Profile
            </button>
          ) : (
            <select
              className="profile-select"
              aria-label="Switch active payer profile"
              value={activeProfile?.id ?? ""}
              onChange={(e) => void handleSwitchProfile(Number(e.target.value))}
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.type === "company" ? "Company" : "Personal"})
                </option>
              ))}
            </select>
          )}
        </div>
      </header>

      <div className="workspace">
        <aside className="sidebar" aria-label="Primary navigation">
          <nav>
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`nav-item ${activeNav === item.key ? "active" : ""}`}
                  onClick={() => void handleNavigate(item.key)}
                >
                  <span className="nav-item-main">
                    <Icon className="nav-icon" />
                    <span>{item.label}</span>
                  </span>
                  {item.companyOnly && <span className="badge">Company</span>}
                </button>
              );
            })}
          </nav>
        </aside>

        <main className="content">
          <UpdateBanner />
          {renderMainContent()}
        </main>
      </div>
    </div>
  );
}

export default App;
