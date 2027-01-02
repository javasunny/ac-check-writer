import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile } from "@tauri-apps/plugin-fs";
import { relaunch } from "@tauri-apps/plugin-process";
import { BankAccountsModal } from "../components/BankAccountsModal";
import { ExpenseCategoriesPanel } from "../components/ExpenseCategoriesPanel";
import { useFeedback } from "../components/FeedbackProvider";
import { checkForUpdate, installUpdate, type UpdateProgress } from "../updater/updater";
import { PdfPreviewModal } from "../components/PdfPreviewModal";
import { StateSelect } from "../components/StateSelect";
import {
  exportDatabaseBackup,
  importDatabaseBackup,
  listAutoBackups,
  listSettings,
  restoreAutoBackup,
  setSetting,
  type BackupFileInfo,
} from "../db/backup";
import { getDb, isTauriRuntime } from "../db/client";
import {
  createBankAccount,
  createPayerProfile,
  deletePayerProfile,
  listBankAccounts,
  updateBankAccount,
  updatePayerProfile,
} from "../db/profiles";
import type { BankAccount, LayoutKey, PayerProfile, PayerProfileType } from "../db/types";
import { renderCalibrationPdf } from "../pdf/calibrationSheet";
import {
  getDefaultLayoutForProfileType,
  getLayoutsForProfileType,
} from "../pdf/layouts";
import { isValidAbaRouting } from "../utils/abaChecksum";
import { formatEin, formatUsPhone, validateEin, validateUsPhone } from "../utils/formatters";
import { maskApiKey } from "../utils/masking";
import {
  describeStoredImage,
  detectImageMime,
  loadImagePreviewUrl,
  optimizeImageBytesToDataUrl,
} from "../utils/signatureFile";
import {
  CPA_TEMPLATE_PLACEHOLDERS,
  DEFAULT_CPA_BODY_TEMPLATE,
  DEFAULT_CPA_SUBJECT_TEMPLATE,
  isSmtpConfigured,
  loadEmailSettings,
  saveEmailSettings,
  SMTP_PRESETS,
  type EmailSettings,
  type SmtpSecurity,
} from "../utils/emailSettings";
import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENAI_MODEL,
  loadOcrSettings,
  saveOcrSettings,
  type OcrProvider,
  type OcrSettings,
} from "../utils/timecardOcr";
import { useEscapeKey } from "../utils/useEscapeKey";
import { useModalAutoFocus } from "../utils/useModalAutoFocus";

interface SettingsPageProps {
  profiles: PayerProfile[];
  activeProfile: PayerProfile | null;
  onProfilesChanged: (selectProfileId?: number) => Promise<void>;
}

type CalibrationUnit = "pt" | "mm" | "in";

const PT_PER_INCH = 72;
const PT_PER_MM = 72 / 25.4;

const CALIBRATION_PRESETS: ReadonlyArray<{
  key: string;
  label: string;
  xPt: number;
  yPt: number;
}> = [
  { key: "standard", label: "Standard Blank Stock (0, 0)", xPt: 0, yPt: 0 },
  { key: "quickbooks-top", label: "QuickBooks Top Voucher (0, +2 pt)", xPt: 0, yPt: 2 },
  { key: "versacheck-1000", label: "VersaCheck Form #1000 (-1.5, +1.5 pt)", xPt: -1.5, yPt: 1.5 },
  { key: "laser-middle", label: "Laser Middle Check (0, -2 pt)", xPt: 0, yPt: -2 },
  { key: "laser-bottom", label: "Laser Bottom Check (0, +3 pt)", xPt: 0, yPt: 3 },
];

function ptToUnit(pt: number, unit: CalibrationUnit): number {
  if (unit === "in") return Number((pt / PT_PER_INCH).toFixed(3));
  if (unit === "mm") return Number((pt / PT_PER_MM).toFixed(2));
  return Number(pt.toFixed(1));
}

function unitToPt(val: number, unit: CalibrationUnit): number {
  if (unit === "in") return Number((val * PT_PER_INCH).toFixed(2));
  if (unit === "mm") return Number((val * PT_PER_MM).toFixed(2));
  return Number(val.toFixed(2));
}

function nudgeStepPt(unit: CalibrationUnit): number {
  if (unit === "in") return 0.02 * PT_PER_INCH;
  if (unit === "mm") return 0.5 * PT_PER_MM;
  return 1;
}

interface ProfileFormState {
  id: number | null;
  type: PayerProfileType;
  name: string;
  ein: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  default_layout: LayoutKey;
  offset_x_pt: string;
  offset_y_pt: string;
  signature_path: string;
  logo_path: string;
  void_after_days: string;
  bank_id: number | null;
  bank_name: string;
  bank_address: string;
  routing_number: string;
  fractional_number: string;
  account_number: string;
  next_check_number: string;
}

function emptyForm(type: PayerProfileType): ProfileFormState {
  return {
    id: null,
    type,
    name: "",
    ein: "",
    address_line1: "",
    address_line2: "",
    city: "",
    state: "",
    zip: "",
    phone: "",
    default_layout: getDefaultLayoutForProfileType(type),
    offset_x_pt: "0",
    offset_y_pt: "0",
    signature_path: "",
    logo_path: "",
    void_after_days: "0",
    bank_id: null,
    bank_name: "",
    bank_address: "",
    routing_number: "",
    fractional_number: "",
    account_number: "",
    next_check_number: "1001",
  };
}

export function SettingsPage({
  profiles,
  activeProfile,
  onProfilesChanged,
}: SettingsPageProps) {
  const { toast, confirm } = useFeedback();
  const [activeTab, setActiveTab] = useState<"profiles" | "categories" | "backup" | "integrations">("profiles");
  const [bankModalProfile, setBankModalProfile] = useState<PayerProfile | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const profileModalRef = useRef<HTMLFormElement>(null);
  const logoFileInputRef = useRef<HTMLInputElement>(null);
  const signatureFileInputRef = useRef<HTMLInputElement>(null);
  useModalAutoFocus(showProfileModal, profileModalRef);
  const [form, setForm] = useState<ProfileFormState>(emptyForm("company"));
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);
  const [signaturePreviewUrl, setSignaturePreviewUrl] = useState<string | null>(null);
  const [showAccount, setShowAccount] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [calibrationPdf, setCalibrationPdf] = useState<Uint8Array | null>(null);
  const [calibUnit, setCalibUnit] = useState<CalibrationUnit>("pt");

  const [retentionCount, setRetentionCount] = useState("10");
  const [ssBase2025, setSsBase2025] = useState("176100.00");
  const [ssBase2026, setSsBase2026] = useState("184500.00");
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [appVersion, setAppVersion] = useState<string>("");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);

  const [ocrSettings, setOcrSettings] = useState<OcrSettings>({
    provider: "gemini",
    apiKey: "",
    model: DEFAULT_GEMINI_MODEL,
    baseUrl: "",
  });
  const [maskedSavedOcrKey, setMaskedSavedOcrKey] = useState("");
  const [editingOcrKey, setEditingOcrKey] = useState(false);
  const [ocrApiKeyInput, setOcrApiKeyInput] = useState("");
  const [savingOcr, setSavingOcr] = useState(false);

  const [emailSettings, setEmailSettings] = useState<EmailSettings>({
    cpaEmail: "",
    cpaCcEmail: "",
    cpaSubjectTemplate: DEFAULT_CPA_SUBJECT_TEMPLATE,
    cpaBodyTemplate: DEFAULT_CPA_BODY_TEMPLATE,
    fromName: "",
    fromEmail: "",
    smtpHost: "",
    smtpPort: 587,
    smtpSecurity: "starttls",
    smtpUsername: "",
    smtpPassword: "",
  });
  const [hasSavedSmtpPassword, setHasSavedSmtpPassword] = useState(false);
  const [smtpPasswordInput, setSmtpPasswordInput] = useState("");
  const [savingEmail, setSavingEmail] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);

  useEffect(() => {
    if (isTauriRuntime()) {
      getVersion()
        .then((v) => setAppVersion(v))
        .catch(() => setAppVersion(""));
    }
  }, []);

  async function handleCheckForUpdates() {
    if (!isTauriRuntime() || checkingUpdate || updatingApp) return;
    setCheckingUpdate(true);
    try {
      const update = await checkForUpdate();
      if (!update) {
        toast.success("You are on the latest version.");
        return;
      }
      const ok = await confirm({
        title: `Update Available (v${update.version})`,
        message: update.body
          ? `A new version (v${update.version}) is available.\n\n${update.body}\n\nDownload and restart now?`
          : `A new version (v${update.version}) is available. Download and restart now?`,
        confirmLabel: "Update & Restart",
        cancelLabel: "Later",
      });
      if (!ok) return;
      setUpdatingApp(true);
      await installUpdate(update, (p) => setUpdateProgress(p));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      setUpdatingApp(false);
      setUpdateProgress(null);
    } finally {
      setCheckingUpdate(false);
    }
  }

  async function loadBackupAndGlobalSettings() {
    try {
      const db = await getDb();
      const rows = await listSettings(db);
      const map = new Map(rows.map((r) => [r.key, r.value]));
      if (map.get("backup_retention_count")) {
        setRetentionCount(map.get("backup_retention_count")!);
      }
      if (map.get("ss_wage_base_2025")) {
        setSsBase2025((Number(map.get("ss_wage_base_2025")) / 100).toFixed(2));
      }
      if (map.get("ss_wage_base_2026")) {
        setSsBase2026((Number(map.get("ss_wage_base_2026")) / 100).toFixed(2));
      }
      const [loadedOcr, loadedEmail] = await Promise.all([
        loadOcrSettings(db),
        loadEmailSettings(db),
      ]);
      setMaskedSavedOcrKey(maskApiKey(loadedOcr.apiKey));
      setEditingOcrKey(false);
      setOcrApiKeyInput("");
      setOcrSettings({
        provider: loadedOcr.provider,
        apiKey: "",
        model: loadedOcr.model,
        baseUrl: loadedOcr.baseUrl,
      });
      setHasSavedSmtpPassword(Boolean(loadedEmail.smtpPassword));
      setSmtpPasswordInput("");
      setEmailSettings({
        ...loadedEmail,
        smtpPassword: "",
      });
      if (isTauriRuntime()) {
        setBackups(await listAutoBackups());
      }
    } catch {
      // Ignore in initial render
    }
  }

  useEffect(() => {
    void loadBackupAndGlobalSettings();
  }, []);

  useEffect(() => {
    if (!activeProfile) {
      setForm(emptyForm("company"));
      return;
    }
    void loadProfileIntoForm(activeProfile, false);
  }, [activeProfile?.id]);

  async function loadProfileIntoForm(profile: PayerProfile, openModal = true) {
    setError(null);
    setShowAccount(false);

    let defaultBank: BankAccount | undefined;
    const db = await getDb();
    const accounts = await listBankAccounts(db, profile.id);
    defaultBank = accounts[0];

    setForm({
      id: profile.id,
      type: profile.type,
      name: profile.name,
      ein: profile.ein ? formatEin(profile.ein) : "",
      address_line1: profile.address_line1,
      address_line2: profile.address_line2,
      city: profile.city,
      state: profile.state,
      zip: profile.zip,
      phone: formatUsPhone(profile.phone),
      default_layout: profile.default_layout,
      offset_x_pt: String(profile.offset_x_pt),
      offset_y_pt: String(profile.offset_y_pt),
      signature_path: profile.signature_path ?? "",
      logo_path: profile.logo_path ?? "",
      void_after_days: String(profile.void_after_days ?? 0),
      bank_id: defaultBank?.id ?? null,
      bank_name: defaultBank?.bank_name ?? "",
      bank_address: defaultBank?.bank_address ?? "",
      routing_number: defaultBank?.routing_number ?? "",
      fractional_number: defaultBank?.fractional_number ?? "",
      account_number: defaultBank?.account_number ?? "",
      next_check_number: String(defaultBank?.next_check_number ?? 1001),
    });
    if (openModal) {
      setShowProfileModal(true);
    }
  }

  function startNewProfile(type: PayerProfileType) {
    setError(null);
    setShowAccount(true);
    setForm(emptyForm(type));
    setShowProfileModal(true);
  }

  function closeProfileModal() {
    setShowProfileModal(false);
    setError(null);
  }

  useEscapeKey(showProfileModal && !calibrationPdf, closeProfileModal);

  useEffect(() => {
    let cancelled = false;
    loadImagePreviewUrl(form.logo_path)
      .then((url) => {
        if (!cancelled) setLogoPreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setLogoPreviewUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [form.logo_path]);

  useEffect(() => {
    let cancelled = false;
    loadImagePreviewUrl(form.signature_path)
      .then((url) => {
        if (!cancelled) setSignaturePreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setSignaturePreviewUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [form.signature_path]);

  async function handleChooseImage(kind: "logo" | "signature") {
    if (!isTauriRuntime()) {
      const ref = kind === "logo" ? logoFileInputRef : signatureFileInputRef;
      ref.current?.click();
      return;
    }
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg"] }],
      });
      if (typeof selected !== "string") return;
      const bytes = await readFile(selected);
      const dataUrl = await optimizeImageBytesToDataUrl(
        bytes,
        detectImageMime(selected)
      );
      setError(null);
      setForm((prev) =>
        kind === "logo"
          ? { ...prev, logo_path: dataUrl }
          : { ...prev, signature_path: dataUrl }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleBrowserImageFile(
    kind: "logo" | "signature",
    e: ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const dataUrl = await optimizeImageBytesToDataUrl(
        bytes,
        detectImageMime(file.name, file.type)
      );
      setError(null);
      setForm((prev) =>
        kind === "logo"
          ? { ...prev, logo_path: dataUrl }
          : { ...prev, signature_path: dataUrl }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function handleChooseSignature() {
    return handleChooseImage("signature");
  }

  function handleChooseLogo() {
    return handleChooseImage("logo");
  }

  function nudgeOffset(dxPt: number, dyPt: number) {
    setForm((prev) => {
      const nextX = (Number.parseFloat(prev.offset_x_pt) || 0) + dxPt;
      const nextY = (Number.parseFloat(prev.offset_y_pt) || 0) + dyPt;
      return {
        ...prev,
        offset_x_pt: String(Number(nextX.toFixed(2))),
        offset_y_pt: String(Number(nextY.toFixed(2))),
      };
    });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!form.name.trim()) {
      setError("Profile name is required.");
      return;
    }
    if (form.type === "company" && form.ein.trim()) {
      const einCheck = validateEin(form.ein);
      if (!einCheck.valid) {
        setError(einCheck.message ?? "Invalid EIN.");
        return;
      }
    }
    if (!form.bank_name.trim()) {
      setError("Bank name is required.");
      return;
    }
    if (!isValidAbaRouting(form.routing_number.trim())) {
      setError("Routing number must be a valid 9-digit ABA number (checksum failed).");
      return;
    }
    if (!form.account_number.trim()) {
      setError("Account number is required.");
      return;
    }
    const nextCheck = Number.parseInt(form.next_check_number, 10);
    if (!Number.isInteger(nextCheck) || nextCheck <= 0) {
      setError("Next check number must be a positive integer.");
      return;
    }
    const offsetX = Number.parseFloat(form.offset_x_pt) || 0;
    const offsetY = Number.parseFloat(form.offset_y_pt) || 0;
    const voidAfterDays = Math.max(0, Number.parseInt(form.void_after_days, 10) || 0);

    setSaving(true);
    try {
      const db = await getDb();
      if (form.id === null) {
        const newId = await createPayerProfile(
          db,
          {
            type: form.type,
            name: form.name,
            ein: form.type === "company" ? form.ein : "",
            address_line1: form.address_line1,
            address_line2: form.address_line2,
            city: form.city,
            state: form.state,
            zip: form.zip,
            phone: form.phone,
            default_layout: form.default_layout,
            offset_x_pt: offsetX,
            offset_y_pt: offsetY,
            signature_path: form.signature_path || null,
            logo_path: form.logo_path || null,
            void_after_days: voidAfterDays,
          },
          {
            bank_name: form.bank_name,
            bank_address: form.bank_address,
            routing_number: form.routing_number,
            fractional_number: form.fractional_number,
            account_number: form.account_number,
            next_check_number: nextCheck,
          }
        );
        await onProfilesChanged(newId);
        setShowAccount(false);
        setShowProfileModal(false);
        toast.success("Profile and default bank account created.");
      } else {
        await updatePayerProfile(db, form.id, {
          name: form.name,
          ein: form.type === "company" ? form.ein : "",
          address_line1: form.address_line1,
          address_line2: form.address_line2,
          city: form.city,
          state: form.state,
          zip: form.zip,
          phone: form.phone,
          default_layout: form.default_layout,
          offset_x_pt: offsetX,
          offset_y_pt: offsetY,
          signature_path: form.signature_path || null,
          logo_path: form.logo_path || null,
          void_after_days: voidAfterDays,
        });
        if (form.bank_id !== null) {
          await updateBankAccount(db, form.bank_id, {
            bank_name: form.bank_name,
            bank_address: form.bank_address,
            routing_number: form.routing_number,
            fractional_number: form.fractional_number,
            account_number: form.account_number,
            next_check_number: nextCheck,
          });
        } else {
          await createBankAccount(db, form.id, {
            bank_name: form.bank_name,
            bank_address: form.bank_address,
            routing_number: form.routing_number,
            fractional_number: form.fractional_number,
            account_number: form.account_number,
            next_check_number: nextCheck,
            is_default: 1,
          });
        }
        await onProfilesChanged(form.id);
        setShowProfileModal(false);
        toast.success("Profile settings saved.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(profile: PayerProfile) {
    const ok = await confirm({
      title: "Delete Profile",
      message: `Are you sure you want to delete "${profile.name}" and all of its associated bank accounts, payees, checks, and payroll data?`,
      confirmLabel: "Delete Profile",
      danger: true,
    });
    if (!ok) return;
    try {
      const db = await getDb();
      await deletePayerProfile(db, profile.id);
      await onProfilesChanged();
      toast.success(`Deleted profile "${profile.name}".`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handlePreviewCalibration() {
    setError(null);
    const offsetX = Number.parseFloat(form.offset_x_pt) || 0;
    const offsetY = Number.parseFloat(form.offset_y_pt) || 0;
    const bytes = await renderCalibrationPdf({
      layoutKey: form.default_layout,
      offsetXPt: offsetX,
      offsetYPt: offsetY,
    });
    setCalibrationPdf(bytes);
  }

  const availableLayouts = getLayoutsForProfileType(form.type);
  const routingValue = form.routing_number.trim();
  const routingStatus =
    routingValue.length === 0
      ? null
      : isValidAbaRouting(routingValue)
      ? { ok: true, text: "Valid ABA routing number" }
      : { ok: false, text: "Invalid ABA checksum (requires 9 valid digits)" };
  const phoneStatus = form.phone.trim() ? validateUsPhone(form.phone) : null;

  async function handleSaveGlobalSettings() {
    try {
      const db = await getDb();
      const keep = Math.max(1, Number.parseInt(retentionCount, 10) || 10);
      const b25 = Math.round((Number.parseFloat(ssBase2025.replace(/,/g, "")) || 176100) * 100);
      const b26 = Math.round((Number.parseFloat(ssBase2026.replace(/,/g, "")) || 184500) * 100);
      await setSetting(db, "backup_retention_count", String(keep));
      await setSetting(db, "ss_wage_base_2025", String(b25));
      await setSetting(db, "ss_wage_base_2026", String(b26));
      setRetentionCount(String(keep));
      toast.success("Saved global backup and Social Security wage base settings.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleExportDb() {
    if (!isTauriRuntime()) {
      toast.error("Exporting the .db file is available in the desktop app.");
      return;
    }
    try {
      const dest = await save({
        defaultPath: `ac-check-writer-backup-${new Date().toISOString().slice(0, 10)}.db`,
        filters: [{ name: "SQLite Database", extensions: ["db"] }],
      });
      if (!dest) return;
      const db = await getDb();
      await exportDatabaseBackup(db, dest);
      toast.success(`Exported database backup to ${dest}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleImportDb() {
    if (!isTauriRuntime()) {
      toast.error("Restoring a .db backup is available in the desktop app.");
      return;
    }
    try {
      const src = await open({
        multiple: false,
        filters: [{ name: "SQLite Database", extensions: ["db"] }],
      });
      if (typeof src !== "string") return;
      const ok = await confirm({
        title: "Restore Database Backup",
        message:
          "Restore this database backup? A safety copy of your current database will be saved first, and the app will restart automatically.",
        confirmLabel: "Restore & Restart",
        danger: true,
      });
      if (!ok) return;
      const safetyName = await importDatabaseBackup(src);
      toast.success(
        `Database restored.${safetyName ? ` Safety backup saved as ${safetyName}.` : ""} Restarting...`
      );
      await relaunch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRestoreAutoBackup(fileName: string) {
    if (!isTauriRuntime()) {
      toast.error("Restoring a backup is available in the desktop app.");
      return;
    }
    try {
      const ok = await confirm({
        title: "Restore Automatic Backup",
        message: `Restore "${fileName}"? A safety copy of your current database will be saved first, and the app will restart automatically.`,
        confirmLabel: "Restore & Restart",
        danger: true,
      });
      if (!ok) return;
      const safetyName = await restoreAutoBackup(fileName);
      toast.success(
        `Database restored.${safetyName ? ` Safety backup saved as ${safetyName}.` : ""} Restarting...`
      );
      await relaunch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="page-stack">
      <div className="card">
        <div className="card-header-row">
          <div>
            <h1>Settings</h1>
            <p className="muted">
              Manage payer profiles, bank accounts, print calibration, and backups.
            </p>
          </div>
          {activeTab === "profiles" && (
            <div className="button-group">
              <button
                type="button"
                className="btn"
                onClick={() => startNewProfile("company")}
              >
                + New Company
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => startNewProfile("personal")}
              >
                + New Personal
              </button>
            </div>
          )}
        </div>

        <div className="tabs">
          <button
            type="button"
            className={`tab-btn ${activeTab === "profiles" ? "active" : ""}`}
            onClick={() => setActiveTab("profiles")}
          >
            Payer Profiles ({profiles.length})
          </button>
          {activeProfile && (
            <button
              type="button"
              className={`tab-btn ${activeTab === "categories" ? "active" : ""}`}
              onClick={() => setActiveTab("categories")}
            >
              Categories
            </button>
          )}
          <button
            type="button"
            className={`tab-btn ${activeTab === "backup" ? "active" : ""}`}
            onClick={() => setActiveTab("backup")}
          >
            Backup &amp; Payroll Settings
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "integrations" ? "active" : ""}`}
            onClick={() => setActiveTab("integrations")}
          >
            AI OCR &amp; CPA Email
          </button>
        </div>

        {activeTab === "profiles" ? (
          <>
            {error && !showProfileModal && (
              <div className="banner banner-error">{error}</div>
            )}

            {profiles.length === 0 ? (
              <div className="empty-state">
                <p>No payer profiles yet. Create your first profile to get started.</p>
                <div className="button-group" style={{ justifyContent: "center" }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => startNewProfile("company")}
                  >
                    + New Company Profile
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => startNewProfile("personal")}
                  >
                    + New Personal Profile
                  </button>
                </div>
              </div>
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Type</th>
                      <th>Default Layout</th>
                      <th>Offset (pt)</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {profiles.map((p) => (
                      <tr
                        key={p.id}
                        className={activeProfile?.id === p.id ? "row-selected" : ""}
                      >
                        <td>
                          <strong>{p.name}</strong>
                        </td>
                        <td>
                          <span className={`pill pill-${p.type}`}>
                            {p.type === "company" ? "Company" : "Personal"}
                          </span>
                        </td>
                        <td>{p.default_layout}</td>
                        <td>
                          X: {p.offset_x_pt}, Y: {p.offset_y_pt}
                        </td>
                        <td>
                          <div className="button-group">
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setBankModalProfile(p)}
                            >
                              Banks
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => void loadProfileIntoForm(p, true)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              onClick={() => void handleDelete(p)}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : activeTab === "categories" && activeProfile ? (
          <ExpenseCategoriesPanel activeProfile={activeProfile} />
        ) : activeTab === "backup" ? (
          <div>
            <p className="muted">
              Data is stored locally in SQLite without app-level encryption. Use OS
              full-disk encryption (FileVault / BitLocker) for security.
            </p>

            <div className="form-grid">
              <label className="field">
                <span>Auto-backup Retention Count</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={retentionCount}
                  onChange={(e) => setRetentionCount(e.target.value)}
                />
              </label>
              <label className="field">
                <span>SS Wage Base 2025 ($)</span>
                <input
                  type="text"
                  value={ssBase2025}
                  onChange={(e) => setSsBase2025(e.target.value)}
                />
              </label>
              <label className="field">
                <span>SS Wage Base 2026 ($)</span>
                <input
                  type="text"
                  value={ssBase2026}
                  onChange={(e) => setSsBase2026(e.target.value)}
                />
              </label>
            </div>

            <div className="form-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleSaveGlobalSettings()}
              >
                Save Global Settings
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void handleExportDb()}
              >
                Export Backup (.db)
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void handleImportDb()}
              >
                Restore Backup (.db)
              </button>
            </div>

            {backups.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <h3>Recent Automatic Backups ({backups.length})</h3>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>File</th>
                      <th>Size</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {backups.map((b) => (
                      <tr key={b.file_name}>
                        <td>
                          <code>{b.file_name}</code>
                        </td>
                        <td>{(b.size_bytes / 1024).toFixed(1)} KB</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void handleRestoreAutoBackup(b.file_name)}
                          >
                            Restore
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div className="page-stack">
            <div className="subcard">
              <h3>AI Timecard OCR (Optional)</h3>
              <p className="muted small" style={{ marginBottom: 12 }}>
                Configure a vision model API key to automatically read paper punch
                timecard photos. Keys are stored locally in your SQLite database.
                Without a key, manual punch entry works 100% offline.
              </p>
              <div className="form-grid-12">
                <label className="field col-4">
                  <span>Provider</span>
                  <select
                    value={ocrSettings.provider}
                    onChange={(e) => {
                      const nextProvider = e.target.value as OcrProvider;
                      setOcrSettings((prev) => ({
                        ...prev,
                        provider: nextProvider,
                        model:
                          nextProvider === "openai"
                            ? prev.model === DEFAULT_GEMINI_MODEL || !prev.model
                              ? DEFAULT_OPENAI_MODEL
                              : prev.model
                            : prev.model === DEFAULT_OPENAI_MODEL || !prev.model
                              ? DEFAULT_GEMINI_MODEL
                              : prev.model,
                      }));
                    }}
                  >
                    <option value="gemini">Google Gemini (Recommended)</option>
                    <option value="openai">OpenAI Compatible</option>
                  </select>
                </label>

                <label className="field col-4">
                  <span>Model</span>
                  <input
                    type="text"
                    value={ocrSettings.model}
                    placeholder={
                      ocrSettings.provider === "openai"
                        ? DEFAULT_OPENAI_MODEL
                        : DEFAULT_GEMINI_MODEL
                    }
                    onChange={(e) =>
                      setOcrSettings((prev) => ({ ...prev, model: e.target.value }))
                    }
                  />
                </label>

                <label className="field col-4">
                  <span>API Key</span>
                  {maskedSavedOcrKey && !editingOcrKey ? (
                    <input
                      type="text"
                      readOnly
                      value={maskedSavedOcrKey}
                      aria-label="API Key (masked)"
                      title="Click to replace saved API key"
                      onFocus={() => {
                        setEditingOcrKey(true);
                        setOcrApiKeyInput("");
                      }}
                      onClick={() => {
                        setEditingOcrKey(true);
                        setOcrApiKeyInput("");
                      }}
                    />
                  ) : (
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={ocrApiKeyInput}
                      placeholder={
                        maskedSavedOcrKey
                          ? "Paste new API key (leave blank to keep)"
                          : "Paste API key"
                      }
                      onChange={(e) => setOcrApiKeyInput(e.target.value)}
                      onBlur={() => {
                        if (!ocrApiKeyInput.trim() && maskedSavedOcrKey) {
                          setEditingOcrKey(false);
                        }
                      }}
                    />
                  )}
                </label>

                {ocrSettings.provider === "openai" && (
                  <label className="field col-12">
                    <span>Base URL (optional)</span>
                    <input
                      type="text"
                      placeholder="https://api.openai.com/v1"
                      value={ocrSettings.baseUrl}
                      onChange={(e) =>
                        setOcrSettings((prev) => ({ ...prev, baseUrl: e.target.value }))
                      }
                    />
                  </label>
                )}
              </div>
              <div className="form-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={savingOcr}
                  onClick={() => {
                    void (async () => {
                      setSavingOcr(true);
                      try {
                        const db = await getDb();
                        const trimmedKey = ocrApiKeyInput.trim();
                        await saveOcrSettings(db, {
                          provider: ocrSettings.provider,
                          model: ocrSettings.model,
                          baseUrl: ocrSettings.baseUrl,
                          apiKey: trimmedKey ? trimmedKey : undefined,
                        });
                        if (trimmedKey) {
                          setMaskedSavedOcrKey(maskApiKey(trimmedKey));
                        }
                        setOcrApiKeyInput("");
                        setEditingOcrKey(false);
                        toast.success("AI OCR settings saved.");
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : String(err));
                      } finally {
                        setSavingOcr(false);
                      }
                    })();
                  }}
                >
                  {savingOcr ? "Saving..." : "Save AI OCR Settings"}
                </button>
                {maskedSavedOcrKey && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={savingOcr}
                    onClick={() => {
                      void (async () => {
                        const ok = await confirm({
                          title: "Clear Saved API Key",
                          message:
                            "Remove the saved AI OCR API key from this database? Manual timecard entry will continue to work offline.",
                          confirmLabel: "Clear Key",
                          danger: true,
                        });
                        if (!ok) return;
                        setSavingOcr(true);
                        try {
                          const db = await getDb();
                          await saveOcrSettings(db, {
                            provider: ocrSettings.provider,
                            model: ocrSettings.model,
                            baseUrl: ocrSettings.baseUrl,
                            apiKey: "",
                          });
                          setMaskedSavedOcrKey("");
                          setEditingOcrKey(false);
                          setOcrApiKeyInput("");
                          toast.success("Saved AI OCR API key cleared.");
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : String(err));
                        } finally {
                          setSavingOcr(false);
                        }
                      })();
                    }}
                  >
                    Clear Saved Key
                  </button>
                )}
              </div>
            </div>

            <div className="subcard">
              <h3>CPA Email &amp; SMTP Server</h3>
              <p className="muted small" style={{ marginBottom: 12 }}>
                Send the monthly CPA Excel summary directly from Reports. For Gmail
                or iCloud, use an <strong>App Password</strong> rather than your
                normal login password.
              </p>
              <div className="form-grid-12">
                <label className="field col-6">
                  <span>Default CPA Email</span>
                  <input
                    type="email"
                    placeholder="cpa@example.com"
                    value={emailSettings.cpaEmail}
                    onChange={(e) =>
                      setEmailSettings((prev) => ({ ...prev, cpaEmail: e.target.value }))
                    }
                  />
                </label>
                <label className="field col-6">
                  <span>Default CC Email (optional)</span>
                  <input
                    type="text"
                    placeholder="owner@company.com"
                    value={emailSettings.cpaCcEmail}
                    onChange={(e) =>
                      setEmailSettings((prev) => ({ ...prev, cpaCcEmail: e.target.value }))
                    }
                  />
                </label>
                <label className="field col-6">
                  <span>Sender Name</span>
                  <input
                    type="text"
                    placeholder={activeProfile?.name || "AC GROUP USA INC"}
                    value={emailSettings.fromName}
                    onChange={(e) =>
                      setEmailSettings((prev) => ({ ...prev, fromName: e.target.value }))
                    }
                  />
                </label>
                <label className="field col-6">
                  <span>From Email</span>
                  <input
                    type="email"
                    placeholder="you@gmail.com"
                    value={emailSettings.fromEmail}
                    onChange={(e) =>
                      setEmailSettings((prev) => ({ ...prev, fromEmail: e.target.value }))
                    }
                  />
                </label>
                <label className="field col-4">
                  <span>SMTP Preset</span>
                  <select
                    value={
                      SMTP_PRESETS.find(
                        (p) =>
                          p.host &&
                          p.host === emailSettings.smtpHost &&
                          p.port === emailSettings.smtpPort
                      )?.key ?? "custom"
                    }
                    onChange={(e) => {
                      const preset = SMTP_PRESETS.find((p) => p.key === e.target.value);
                      if (preset && preset.host) {
                        setEmailSettings((prev) => ({
                          ...prev,
                          smtpHost: preset.host,
                          smtpPort: preset.port,
                          smtpSecurity: preset.security,
                        }));
                      }
                    }}
                  >
                    {SMTP_PRESETS.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field col-4">
                  <span>SMTP Host</span>
                  <input
                    type="text"
                    placeholder="smtp.gmail.com"
                    value={emailSettings.smtpHost}
                    onChange={(e) =>
                      setEmailSettings((prev) => ({ ...prev, smtpHost: e.target.value }))
                    }
                  />
                </label>
                <label className="field col-2">
                  <span>Port</span>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={emailSettings.smtpPort}
                    onChange={(e) =>
                      setEmailSettings((prev) => ({
                        ...prev,
                        smtpPort: Number.parseInt(e.target.value, 10) || 587,
                      }))
                    }
                  />
                </label>
                <label className="field col-2">
                  <span>Security</span>
                  <select
                    value={emailSettings.smtpSecurity}
                    onChange={(e) =>
                      setEmailSettings((prev) => ({
                        ...prev,
                        smtpSecurity: e.target.value as SmtpSecurity,
                      }))
                    }
                  >
                    <option value="starttls">STARTTLS</option>
                    <option value="smtps">SSL/TLS</option>
                  </select>
                </label>
                <label className="field col-6">
                  <span>SMTP Username</span>
                  <input
                    type="text"
                    placeholder="you@gmail.com"
                    value={emailSettings.smtpUsername}
                    onChange={(e) =>
                      setEmailSettings((prev) => ({
                        ...prev,
                        smtpUsername: e.target.value,
                      }))
                    }
                  />
                </label>
                <label className="field col-6">
                  <span>SMTP Password / App Password</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={smtpPasswordInput}
                    placeholder={
                      hasSavedSmtpPassword
                        ? "Saved — enter new password to replace"
                        : "Enter app password"
                    }
                    onChange={(e) => setSmtpPasswordInput(e.target.value)}
                  />
                </label>

                <label className="field col-12">
                  <span>Default Subject Template</span>
                  <input
                    type="text"
                    value={emailSettings.cpaSubjectTemplate}
                    onChange={(e) =>
                      setEmailSettings((prev) => ({
                        ...prev,
                        cpaSubjectTemplate: e.target.value,
                      }))
                    }
                  />
                </label>
                <label className="field col-12">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <span>Default Message Template</span>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() =>
                        setEmailSettings((prev) => ({
                          ...prev,
                          cpaSubjectTemplate: DEFAULT_CPA_SUBJECT_TEMPLATE,
                          cpaBodyTemplate: DEFAULT_CPA_BODY_TEMPLATE,
                        }))
                      }
                    >
                      Reset Template
                    </button>
                  </div>
                  <textarea
                    rows={6}
                    value={emailSettings.cpaBodyTemplate}
                    onChange={(e) =>
                      setEmailSettings((prev) => ({
                        ...prev,
                        cpaBodyTemplate: e.target.value,
                      }))
                    }
                  />
                  <small className="muted">
                    Available placeholders: <code>{CPA_TEMPLATE_PLACEHOLDERS}</code>
                  </small>
                </label>
              </div>
              <div className="form-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={testingEmail || !isSmtpConfigured(emailSettings)}
                  onClick={() => {
                    void (async () => {
                      if (!isTauriRuntime()) {
                        toast.error("Test email sending is available in the desktop app.");
                        return;
                      }
                      const recipient =
                        emailSettings.fromEmail.trim() || emailSettings.cpaEmail.trim();
                      if (!recipient) {
                        toast.error("Enter a From Email first.");
                        return;
                      }
                      setTestingEmail(true);
                      try {
                        let resolvedPassword = smtpPasswordInput;
                        if (!resolvedPassword) {
                          const db = await getDb();
                          const saved = await loadEmailSettings(db);
                          resolvedPassword = saved.smtpPassword;
                        }
                        await invoke("send_smtp_email", {
                          input: {
                            host: emailSettings.smtpHost,
                            port: emailSettings.smtpPort,
                            security: emailSettings.smtpSecurity,
                            username: emailSettings.smtpUsername,
                            password: resolvedPassword,
                            fromEmail: emailSettings.fromEmail,
                            fromName: emailSettings.fromName,
                            toEmail: recipient,
                            ccEmail: "",
                            subject: "AC Check Writer — SMTP Test Email",
                            body: "Your SMTP settings in AC Check Writer are working properly.",
                            attachmentName: "",
                            attachmentBytes: [],
                          },
                        });
                        toast.success(`Test email sent to ${recipient}.`);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : String(err));
                      } finally {
                        setTestingEmail(false);
                      }
                    })();
                  }}
                >
                  {testingEmail ? "Sending Test..." : "Send Test Email"}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={savingEmail}
                  onClick={() => {
                    void (async () => {
                      setSavingEmail(true);
                      try {
                        const db = await getDb();
                        await saveEmailSettings(db, {
                          ...emailSettings,
                          smtpPassword: smtpPasswordInput ? smtpPasswordInput : undefined,
                        });
                        if (smtpPasswordInput) {
                          setHasSavedSmtpPassword(true);
                        }
                        setSmtpPasswordInput("");
                        toast.success("Email & SMTP settings saved.");
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : String(err));
                      } finally {
                        setSavingEmail(false);
                      }
                    })();
                  }}
                >
                  {savingEmail ? "Saving..." : "Save Email Settings"}
                </button>
                {hasSavedSmtpPassword && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={savingEmail}
                    onClick={() => {
                      void (async () => {
                        const ok = await confirm({
                          title: "Clear Saved SMTP Password",
                          message:
                            "Remove the saved SMTP password from this database? You can re-enter it anytime to resume direct SMTP sending.",
                          confirmLabel: "Clear Password",
                          danger: true,
                        });
                        if (!ok) return;
                        setSavingEmail(true);
                        try {
                          const db = await getDb();
                          await saveEmailSettings(db, {
                            ...emailSettings,
                            smtpPassword: "",
                          });
                          setHasSavedSmtpPassword(false);
                          setSmtpPasswordInput("");
                          toast.success("Saved SMTP password cleared.");
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : String(err));
                        } finally {
                          setSavingEmail(false);
                        }
                      })();
                    }}
                  >
                    Clear Saved Password
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header-row">
          <div>
            <h2>About &amp; Updates</h2>
            <p className="muted">
              AC Check Writer{appVersion ? ` v${appVersion}` : ""} — checks GitHub Releases for signed updates.
            </p>
          </div>
          {isTauriRuntime() ? (
            <button
              type="button"
              className="btn"
              onClick={() => void handleCheckForUpdates()}
              disabled={checkingUpdate || updatingApp}
            >
              {updatingApp
                ? updateProgress?.stage === "relaunching"
                  ? "Restarting..."
                  : updateProgress?.stage === "installing"
                  ? "Installing..."
                  : updateProgress?.percent !== null && updateProgress?.percent !== undefined
                  ? `Downloading ${updateProgress.percent}%`
                  : "Downloading..."
                : checkingUpdate
                ? "Checking..."
                : "Check for Updates"}
            </button>
          ) : (
            <span className="muted" style={{ fontSize: 13 }}>
              Auto-update is available in the desktop app.
            </span>
          )}
        </div>
        {updatingApp && updateProgress?.percent !== null && updateProgress?.percent !== undefined && (
          <div className="update-progress-track" aria-hidden="true">
            <div
              className="update-progress-fill"
              style={{ width: `${updateProgress.percent}%` }}
            />
          </div>
        )}
      </div>

      {showProfileModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={form.id === null ? "Create Profile" : "Edit Profile"}
        >
          <form
            ref={profileModalRef}
            className="modal-panel modal-form modal-form-wide"
            onSubmit={(e) => void handleSubmit(e)}
          >
            <div className="modal-header">
              <div>
                <h2>
                  {form.id === null
                    ? `Create ${form.type === "company" ? "Company" : "Personal"} Profile`
                    : `Edit Profile: ${form.name}`}
                </h2>
                <p className="muted small">
                  Configure address, bank account, layout, signature, and print
                  offsets.
                </p>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Close"
                onClick={closeProfileModal}
              >
                ×
              </button>
            </div>

            {error && <div className="banner banner-error">{error}</div>}

            <div className="modal-body-scroll">
              <div className="form-grid-12">
                <label className="field col-4">
                  <span>Profile Type</span>
                  <select
                    value={form.type}
                    disabled={form.id !== null}
                    onChange={(e) => {
                      const nextType = e.target.value as PayerProfileType;
                      setForm((prev) => ({
                        ...prev,
                        type: nextType,
                        default_layout: getDefaultLayoutForProfileType(nextType),
                      }));
                    }}
                  >
                    <option value="company">Company</option>
                    <option value="personal">Personal</option>
                  </select>
                </label>

                <label className="field col-8">
                  <span>
                    {form.type === "company" ? "Company Name" : "Full Name"} *
                  </span>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder={
                      form.type === "company" ? "ACME Logistics LLC" : "Jane Doe"
                    }
                    required
                  />
                </label>

                <label className="field col-8">
                  <span>Address Line 1</span>
                  <input
                    type="text"
                    value={form.address_line1}
                    onChange={(e) =>
                      setForm({ ...form, address_line1: e.target.value })
                    }
                  />
                </label>

                <label className="field col-4">
                  <span>Address Line 2</span>
                  <input
                    type="text"
                    value={form.address_line2}
                    onChange={(e) =>
                      setForm({ ...form, address_line2: e.target.value })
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
                  <span>ZIP Code</span>
                  <input
                    type="text"
                    value={form.zip}
                    onChange={(e) => setForm({ ...form, zip: e.target.value })}
                  />
                </label>

                <label className="field col-5">
                  <span>Phone</span>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={form.phone}
                    onChange={(e) =>
                      setForm({ ...form, phone: formatUsPhone(e.target.value) })
                    }
                    placeholder="(312) 555-1234"
                  />
                  {phoneStatus && !phoneStatus.valid && (
                    <small className="text-error">{phoneStatus.message}</small>
                  )}
                </label>

                {form.type === "company" && (() => {
                  const einStatus = form.ein.trim() ? validateEin(form.ein) : null;
                  return (
                    <label className="field col-5">
                      <span>Employer EIN (Optional)</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={10}
                        value={form.ein}
                        onChange={(e) =>
                          setForm({ ...form, ein: formatEin(e.target.value) })
                        }
                        placeholder="12-3456789"
                      />
                      {einStatus && (
                        <small className={einStatus.valid ? "text-ok" : "text-error"}>
                          {einStatus.message}
                        </small>
                      )}
                    </label>
                  );
                })()}
              </div>

              <hr className="divider" />
              <h3>Bank Account</h3>

              <div className="form-grid-12">
                <label className="field col-5">
                  <span>Bank Name *</span>
                  <input
                    type="text"
                    value={form.bank_name}
                    onChange={(e) =>
                      setForm({ ...form, bank_name: e.target.value })
                    }
                    required
                  />
                </label>

                <label className="field col-7">
                  <span>Bank Address</span>
                  <input
                    type="text"
                    value={form.bank_address}
                    onChange={(e) =>
                      setForm({ ...form, bank_address: e.target.value })
                    }
                  />
                </label>

                <label className="field col-4">
                  <span>Routing Number (ABA 9 digits) *</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={9}
                    value={form.routing_number}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        routing_number: e.target.value.replace(/\D/g, ""),
                      })
                    }
                    placeholder="021000021"
                    required
                  />
                  {routingStatus && (
                    <small className={routingStatus.ok ? "text-ok" : "text-error"}>
                      {routingStatus.text}
                    </small>
                  )}
                </label>

                <label className="field col-5">
                  <span>Account Number *</span>
                  <div className="input-with-icon">
                    <input
                      type={showAccount ? "text" : "password"}
                      value={form.account_number}
                      onChange={(e) =>
                        setForm({ ...form, account_number: e.target.value })
                      }
                      required
                    />
                    <button
                      type="button"
                      className="input-icon-btn"
                      aria-label={
                        showAccount ? "Hide account number" : "Show account number"
                      }
                      title={
                        showAccount ? "Hide account number" : "Show account number"
                      }
                      onClick={() => setShowAccount((v) => !v)}
                    >
                      {showAccount ? (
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
                </label>

                <label className="field col-3">
                  <span>Next Check # *</span>
                  <input
                    type="number"
                    min={1}
                    value={form.next_check_number}
                    onChange={(e) =>
                      setForm({ ...form, next_check_number: e.target.value })
                    }
                    required
                  />
                </label>

                <label className="field col-4">
                  <span>Bank Fractional # (Optional)</span>
                  <input
                    type="text"
                    value={form.fractional_number}
                    onChange={(e) =>
                      setForm({ ...form, fractional_number: e.target.value })
                    }
                    placeholder="e.g. 2-1/710"
                  />
                </label>
              </div>

              <hr className="divider" />
              <h3>Check Layout, Branding &amp; Security</h3>
              <div className="form-grid-12">
                <label className="field col-8">
                  <span>Default Layout</span>
                  <select
                    value={form.default_layout}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        default_layout: e.target.value as LayoutKey,
                      })
                    }
                  >
                    {availableLayouts.map((layout) => (
                      <option key={layout.key} value={layout.key}>
                        {layout.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field col-4">
                  <span>Void After Notice</span>
                  <select
                    value={form.void_after_days}
                    onChange={(e) =>
                      setForm({ ...form, void_after_days: e.target.value })
                    }
                  >
                    <option value="0">None</option>
                    <option value="60">VOID AFTER 60 DAYS</option>
                    <option value="90">VOID AFTER 90 DAYS</option>
                    <option value="180">VOID AFTER 180 DAYS</option>
                  </select>
                </label>

                <div className="field col-6">
                  <span>Company Logo (Optional PNG/JPG)</span>
                  <input
                    ref={logoFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg"
                    hidden
                    onChange={(e) => void handleBrowserImageFile("logo", e)}
                  />
                  <div className="image-picker-row">
                    {logoPreviewUrl && (
                      <div className="image-picker-preview">
                        <img src={logoPreviewUrl} alt="Company logo preview" />
                      </div>
                    )}
                    <div
                      className={`image-picker-status${
                        form.logo_path && !logoPreviewUrl
                          ? " is-missing"
                          : form.logo_path
                            ? " has-value"
                            : ""
                      }`}
                    >
                      {form.logo_path && !logoPreviewUrl
                        ? "File not found — click Replace to re-select"
                        : describeStoredImage(form.logo_path, "No logo selected")}
                    </div>
                    <div className="image-picker-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleChooseLogo()}
                      >
                        {form.logo_path ? "Replace" : "Browse"}
                      </button>
                      {form.logo_path && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => setForm({ ...form, logo_path: "" })}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="field col-6">
                  <span>Signature Image (Optional PNG/JPG)</span>
                  <input
                    ref={signatureFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg"
                    hidden
                    onChange={(e) => void handleBrowserImageFile("signature", e)}
                  />
                  <div className="image-picker-row">
                    {signaturePreviewUrl && (
                      <div className="image-picker-preview">
                        <img
                          src={signaturePreviewUrl}
                          alt="Signature image preview"
                        />
                      </div>
                    )}
                    <div
                      className={`image-picker-status${
                        form.signature_path && !signaturePreviewUrl
                          ? " is-missing"
                          : form.signature_path
                            ? " has-value"
                            : ""
                      }`}
                    >
                      {form.signature_path && !signaturePreviewUrl
                        ? "File not found — click Replace to re-select"
                        : describeStoredImage(
                            form.signature_path,
                            "No signature selected"
                          )}
                    </div>
                    <div className="image-picker-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleChooseSignature()}
                      >
                        {form.signature_path ? "Replace" : "Browse"}
                      </button>
                      {form.signature_path && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() =>
                            setForm({ ...form, signature_path: "" })
                          }
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="calibration-box">
                <div className="calibration-header">
                  <div>
                    <h3 style={{ margin: 0 }}>Print Calibration</h3>
                    <p className="muted small" style={{ marginTop: 2 }}>
                      Fine-tune alignment for your printer. +X moves right, +Y moves up.
                    </p>
                  </div>
                  <div className="unit-toggle" role="group" aria-label="Calibration unit">
                    {(["pt", "mm", "in"] as const).map((u) => (
                      <button
                        key={u}
                        type="button"
                        className={`unit-btn${calibUnit === u ? " active" : ""}`}
                        onClick={() => setCalibUnit(u)}
                      >
                        {u}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="form-grid-12" style={{ alignItems: "end" }}>
                  <label className="field col-6">
                    <span>Check Stock Preset</span>
                    <select
                      value={
                        CALIBRATION_PRESETS.find(
                          (p) =>
                            Math.abs((Number.parseFloat(form.offset_x_pt) || 0) - p.xPt) < 0.05 &&
                            Math.abs((Number.parseFloat(form.offset_y_pt) || 0) - p.yPt) < 0.05
                        )?.key ?? "custom"
                      }
                      onChange={(e) => {
                        const preset = CALIBRATION_PRESETS.find((p) => p.key === e.target.value);
                        if (preset) {
                          setForm((prev) => ({
                            ...prev,
                            offset_x_pt: String(preset.xPt),
                            offset_y_pt: String(preset.yPt),
                          }));
                        }
                      }}
                    >
                      {CALIBRATION_PRESETS.map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.label}
                        </option>
                      ))}
                      <option value="custom">Custom Offset</option>
                    </select>
                  </label>

                  <label className="field col-3">
                    <span>Offset X ({calibUnit})</span>
                    <input
                      type="number"
                      step={calibUnit === "in" ? "0.01" : calibUnit === "mm" ? "0.1" : "0.5"}
                      value={ptToUnit(Number.parseFloat(form.offset_x_pt) || 0, calibUnit)}
                      onChange={(e) => {
                        const v = Number.parseFloat(e.target.value);
                        setForm((prev) => ({
                          ...prev,
                          offset_x_pt: String(Number.isFinite(v) ? unitToPt(v, calibUnit) : 0),
                        }));
                      }}
                    />
                  </label>

                  <label className="field col-3">
                    <span>Offset Y ({calibUnit})</span>
                    <input
                      type="number"
                      step={calibUnit === "in" ? "0.01" : calibUnit === "mm" ? "0.1" : "0.5"}
                      value={ptToUnit(Number.parseFloat(form.offset_y_pt) || 0, calibUnit)}
                      onChange={(e) => {
                        const v = Number.parseFloat(e.target.value);
                        setForm((prev) => ({
                          ...prev,
                          offset_y_pt: String(Number.isFinite(v) ? unitToPt(v, calibUnit) : 0),
                        }));
                      }}
                    />
                  </label>
                </div>

                <div className="calibration-controls">
                  <div className="nudge-pad" role="group" aria-label="Nudge print offset">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => nudgeOffset(-nudgeStepPt(calibUnit), 0)}
                    >
                      ← Left
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => nudgeOffset(0, nudgeStepPt(calibUnit))}
                    >
                      ↑ Up
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => nudgeOffset(0, -nudgeStepPt(calibUnit))}
                    >
                      ↓ Down
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => nudgeOffset(nudgeStepPt(calibUnit), 0)}
                    >
                      Right →
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() =>
                        setForm((prev) => ({ ...prev, offset_x_pt: "0", offset_y_pt: "0" }))
                      }
                    >
                      Reset
                    </button>
                  </div>

                  <button
                    type="button"
                    className="btn"
                    onClick={() => void handlePreviewCalibration()}
                  >
                    Print Calibration Sheet
                  </button>
                </div>
              </div>
            </div>

            <div className="form-actions modal-footer-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={closeProfileModal}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving
                  ? "Saving..."
                  : form.id === null
                  ? "Create Profile"
                  : "Save Settings"}
              </button>
            </div>
          </form>
        </div>
      )}

      {calibrationPdf && (
        <PdfPreviewModal
          title="Calibration Test Sheet"
          fileName={`calibration-${form.default_layout}.pdf`}
          pdfBytes={calibrationPdf}
          onClose={() => setCalibrationPdf(null)}
        />
      )}

      {bankModalProfile && (
        <BankAccountsModal
          profile={bankModalProfile}
          onChanged={async () => {
            await onProfilesChanged(bankModalProfile.id);
            if (activeProfile?.id === bankModalProfile.id) {
              await loadProfileIntoForm(bankModalProfile, false);
            }
          }}
          onClose={() => setBankModalProfile(null)}
        />
      )}
    </div>
  );
}
