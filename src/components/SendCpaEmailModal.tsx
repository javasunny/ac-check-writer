import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { useFeedback } from "./FeedbackProvider";
import { getDb, isTauriRuntime } from "../db/client";
import {
  CPA_TEMPLATE_PLACEHOLDERS,
  DEFAULT_CPA_BODY_TEMPLATE,
  DEFAULT_CPA_SUBJECT_TEMPLATE,
  isSmtpConfigured,
  loadEmailSettings,
  renderEmailTemplate,
  saveCpaEmailDefaults,
  type CpaEmailTemplateVars,
  type EmailSettings,
} from "../utils/emailSettings";
import { useEscapeKey } from "../utils/useEscapeKey";
import { useModalAutoFocus } from "../utils/useModalAutoFocus";

interface SendCpaEmailModalProps {
  templateVars: CpaEmailTemplateVars;
  attachmentName: string;
  attachmentBytes: Uint8Array;
  onClose: () => void;
}

export function SendCpaEmailModal({
  templateVars,
  attachmentName,
  attachmentBytes,
  onClose,
}: SendCpaEmailModalProps) {
  const { toast } = useFeedback();
  const modalRef = useRef<HTMLDivElement>(null);
  useEscapeKey(true, onClose);
  useModalAutoFocus(true, modalRef);

  const [settings, setSettings] = useState<EmailSettings | null>(null);
  const [toEmail, setToEmail] = useState("");
  const [ccEmail, setCcEmail] = useState("");
  const [subject, setSubject] = useState(() =>
    renderEmailTemplate(DEFAULT_CPA_SUBJECT_TEMPLATE, templateVars)
  );
  const [body, setBody] = useState(() =>
    renderEmailTemplate(DEFAULT_CPA_BODY_TEMPLATE, templateVars)
  );
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [sending, setSending] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const db = await getDb();
      const loaded = await loadEmailSettings(db);
      setSettings(loaded);
      setToEmail(loaded.cpaEmail);
      setCcEmail(loaded.cpaCcEmail);
      setSubject(renderEmailTemplate(loaded.cpaSubjectTemplate, templateVars));
      setBody(renderEmailTemplate(loaded.cpaBodyTemplate, templateVars));
    })();
  }, []);

  const smtpReady = settings ? isSmtpConfigured(settings) : false;
  const inTauri = isTauriRuntime();

  async function handleSaveAsDefault() {
    setError(null);
    setSavingDefaults(true);
    try {
      const db = await getDb();
      await saveCpaEmailDefaults(db, {
        cpaEmail: toEmail,
        cpaCcEmail: ccEmail,
        cpaSubjectTemplate: subject,
        cpaBodyTemplate: body,
      });
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              cpaEmail: toEmail.trim(),
              cpaCcEmail: ccEmail.trim(),
              cpaSubjectTemplate: subject.trim() || DEFAULT_CPA_SUBJECT_TEMPLATE,
              cpaBodyTemplate: body || DEFAULT_CPA_BODY_TEMPLATE,
            }
          : prev
      );
      toast.success("Saved To, CC, Subject, and Message as default template.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingDefaults(false);
    }
  }

  function handleResetDefault() {
    setSubject(renderEmailTemplate(DEFAULT_CPA_SUBJECT_TEMPLATE, templateVars));
    setBody(renderEmailTemplate(DEFAULT_CPA_BODY_TEMPLATE, templateVars));
  }

  async function handleSendSmtp() {
    setError(null);
    if (!inTauri) {
      setError("Direct SMTP sending is available in the desktop app.");
      return;
    }
    if (!settings || !smtpReady) {
      setError(
        "SMTP is not configured yet. Go to Settings → AI OCR & CPA Email to configure your mail server."
      );
      return;
    }
    if (!toEmail.trim()) {
      setError("Please enter the CPA recipient email address.");
      return;
    }

    setSending(true);
    try {
      await invoke("send_smtp_email", {
        input: {
          host: settings.smtpHost,
          port: settings.smtpPort,
          security: settings.smtpSecurity,
          username: settings.smtpUsername,
          password: settings.smtpPassword,
          fromEmail: settings.fromEmail,
          fromName: settings.fromName,
          toEmail: toEmail.trim(),
          ccEmail: ccEmail.trim(),
          subject: renderEmailTemplate(subject.trim(), templateVars),
          body: renderEmailTemplate(body, templateVars),
          attachmentName,
          attachmentBytes: Array.from(attachmentBytes),
        },
      });
      toast.success(`Email sent to ${toEmail.trim()} with ${attachmentName}.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  async function handleOpenMailApp() {
    setError(null);
    if (!inTauri) {
      setError("Opening Mail.app is available in the desktop app.");
      return;
    }
    setDrafting(true);
    try {
      await invoke("draft_email_in_mail_app", {
        toEmail: toEmail.trim(),
        ccEmail: ccEmail.trim(),
        subject: renderEmailTemplate(subject.trim(), templateVars),
        body: renderEmailTemplate(body, templateVars),
        attachmentName,
        attachmentBytes: Array.from(attachmentBytes),
      });
      toast.success("Opened draft email in Mail app with Excel attached.");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDrafting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Email CPA Report"
      onClick={(e) => {
        if (e.target === e.currentTarget && !sending && !drafting) onClose();
      }}
    >
      <div className="modal-panel modal-form" ref={modalRef} style={{ maxWidth: 660 }}>
        <div className="modal-header">
          <div>
            <h2>Email Monthly Summary to CPA</h2>
            <p className="muted small">
              Attachment: <code>{attachmentName}</code> (
              {(attachmentBytes.byteLength / 1024).toFixed(1)} KB)
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="modal-body-scroll">
          {error && <div className="banner banner-error">{error}</div>}
          {!smtpReady && (
            <div className="banner banner-warn">
              SMTP is not configured yet. You can still click{" "}
              <strong>Open in Mail App</strong> on macOS, or configure SMTP in{" "}
              <strong>Settings → AI OCR &amp; CPA Email</strong>.
            </div>
          )}

          <div className="form-grid-12">
            <label className="field col-6">
              <span>To (CPA Email)</span>
              <input
                type="email"
                placeholder="cpa@example.com"
                value={toEmail}
                onChange={(e) => setToEmail(e.target.value)}
              />
            </label>
            <label className="field col-6">
              <span>CC (optional)</span>
              <input
                type="text"
                placeholder="owner@company.com"
                value={ccEmail}
                onChange={(e) => setCcEmail(e.target.value)}
              />
            </label>
            <label className="field col-12">
              <span>Subject</span>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>
            <label className="field col-12">
              <span>Message</span>
              <textarea
                rows={7}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
              <small className="muted">
                Placeholders supported when saving as default:{" "}
                <code>{CPA_TEMPLATE_PLACEHOLDERS}</code>
              </small>
            </label>
          </div>
        </div>

        <div className="form-actions modal-footer-actions timecard-modal-footer">
          <div className="button-group" style={{ flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={savingDefaults || sending || drafting}
              onClick={() => void handleSaveAsDefault()}
            >
              {savingDefaults ? "Saving..." : "Save as Default"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={sending || drafting}
              onClick={handleResetDefault}
            >
              Reset Default
            </button>
          </div>
          <div className="button-group" style={{ flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={sending || drafting}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn"
              disabled={drafting || sending}
              onClick={() => void handleOpenMailApp()}
            >
              {drafting ? "Opening Mail..." : "Open in Mail App"}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={sending || drafting || !smtpReady}
              onClick={() => void handleSendSmtp()}
            >
              {sending ? "Sending..." : "Send via SMTP"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
