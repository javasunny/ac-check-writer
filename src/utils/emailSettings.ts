import { listSettings, setSetting } from "../db/backup";
import type { SqlDb } from "../db/profiles";

export type SmtpSecurity = "starttls" | "smtps";

export interface EmailSettings {
  cpaEmail: string;
  cpaCcEmail: string;
  cpaSubjectTemplate: string;
  cpaBodyTemplate: string;
  fromName: string;
  fromEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: SmtpSecurity;
  smtpUsername: string;
  smtpPassword: string;
}

export interface CpaEmailTemplateVars {
  company: string;
  month: string;
  year: string;
  paychecks: string;
  hours: string;
  gross: string;
  fica: string;
  state_tax: string;
  net: string;
}

export const DEFAULT_CPA_SUBJECT_TEMPLATE =
  "{company} - Payroll Summary ({month} {year})";

export const DEFAULT_CPA_BODY_TEMPLATE = [
  "Hi,",
  "",
  "Please find attached the monthly payroll summary for {company} for {month} {year}.",
  "",
  "Totals ({paychecks} paychecks):",
  "- Total Hours: {hours}",
  "- Gross Paid: {gross}",
  "- FICA (7.65%): {fica}",
  "- State Withholding: {state_tax}",
  "- Net Paid: {net}",
  "",
  "Best regards,",
  "{company}",
].join("\n");

export const CPA_TEMPLATE_PLACEHOLDERS =
  "{company}, {month}, {year}, {paychecks}, {hours}, {gross}, {fica}, {state_tax}, {net}";

export function renderEmailTemplate(
  template: string,
  vars: CpaEmailTemplateVars
): string {
  return template.replace(/\{([a-z_]+)\}/gi, (match, key: string) => {
    const k = key.toLowerCase() as keyof CpaEmailTemplateVars;
    return k in vars ? vars[k] : match;
  });
}

export interface SmtpPreset {
  key: string;
  label: string;
  host: string;
  port: number;
  security: SmtpSecurity;
}

export const SMTP_PRESETS: readonly SmtpPreset[] = [
  { key: "gmail", label: "Gmail (App Password)", host: "smtp.gmail.com", port: 587, security: "starttls" },
  { key: "outlook", label: "Outlook / Microsoft 365", host: "smtp.office365.com", port: 587, security: "starttls" },
  { key: "icloud", label: "iCloud Mail (App Password)", host: "smtp.mail.me.com", port: 587, security: "starttls" },
  { key: "custom", label: "Custom SMTP Server", host: "", port: 587, security: "starttls" },
];

export async function loadEmailSettings(db: SqlDb): Promise<EmailSettings> {
  const rows = await listSettings(db);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const port = Number.parseInt(map.get("smtp_port") ?? "587", 10);
  const security: SmtpSecurity =
    map.get("smtp_security") === "smtps" ? "smtps" : "starttls";

  return {
    cpaEmail: map.get("cpa_email") ?? "",
    cpaCcEmail: map.get("cpa_cc_email") ?? "",
    cpaSubjectTemplate:
      map.get("cpa_subject_template") || DEFAULT_CPA_SUBJECT_TEMPLATE,
    cpaBodyTemplate:
      map.get("cpa_body_template") || DEFAULT_CPA_BODY_TEMPLATE,
    fromName: map.get("smtp_from_name") ?? "",
    fromEmail: map.get("smtp_from_email") ?? "",
    smtpHost: map.get("smtp_host") ?? "",
    smtpPort: Number.isFinite(port) && port > 0 ? port : 587,
    smtpSecurity: security,
    smtpUsername: map.get("smtp_username") ?? "",
    smtpPassword: map.get("smtp_password") ?? "",
  };
}

export async function saveCpaEmailDefaults(
  db: SqlDb,
  defaults: {
    cpaEmail: string;
    cpaCcEmail: string;
    cpaSubjectTemplate: string;
    cpaBodyTemplate: string;
  }
): Promise<void> {
  await setSetting(db, "cpa_email", defaults.cpaEmail.trim());
  await setSetting(db, "cpa_cc_email", defaults.cpaCcEmail.trim());
  await setSetting(
    db,
    "cpa_subject_template",
    defaults.cpaSubjectTemplate.trim() || DEFAULT_CPA_SUBJECT_TEMPLATE
  );
  await setSetting(
    db,
    "cpa_body_template",
    defaults.cpaBodyTemplate || DEFAULT_CPA_BODY_TEMPLATE
  );
}

export type SaveEmailSettingsInput = Omit<EmailSettings, "smtpPassword"> & {
  /** Leave undefined to preserve existing saved password; pass "" to clear it. */
  smtpPassword?: string;
};

export async function saveEmailSettings(
  db: SqlDb,
  settings: SaveEmailSettingsInput
): Promise<void> {
  await saveCpaEmailDefaults(db, {
    cpaEmail: settings.cpaEmail,
    cpaCcEmail: settings.cpaCcEmail,
    cpaSubjectTemplate: settings.cpaSubjectTemplate,
    cpaBodyTemplate: settings.cpaBodyTemplate,
  });
  await setSetting(db, "smtp_from_name", settings.fromName.trim());
  await setSetting(db, "smtp_from_email", settings.fromEmail.trim());
  await setSetting(db, "smtp_host", settings.smtpHost.trim());
  await setSetting(db, "smtp_port", String(settings.smtpPort || 587));
  await setSetting(db, "smtp_security", settings.smtpSecurity);
  await setSetting(db, "smtp_username", settings.smtpUsername.trim());
  if (settings.smtpPassword !== undefined) {
    await setSetting(db, "smtp_password", settings.smtpPassword);
  }
}

export function isSmtpConfigured(s: EmailSettings): boolean {
  return Boolean(s.smtpHost.trim() && s.smtpPort > 0 && s.fromEmail.trim());
}
