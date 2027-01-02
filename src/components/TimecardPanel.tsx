import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { useFeedback } from "./FeedbackProvider";
import { PhoneScanModal } from "./PhoneScanModal";
import { getDb } from "../db/client";
import {
  createEmptyTimecardDay,
  evaluateTimecardDay,
  formatMinutesToTime,
  formatWorkedMinutes,
  parseTimeToMinutes,
  shouldAutoDeductLunch,
  summarizeTimecard,
  type TimecardDayDraft,
} from "../payroll/timecard";
import { loadOcrSettings, recognizeTimecardImage } from "../utils/timecardOcr";
import { useEscapeKey } from "../utils/useEscapeKey";
import { useModalAutoFocus } from "../utils/useModalAutoFocus";

interface TimecardPanelProps {
  employeeName: string;
  periodStart: string;
  periodEnd: string;
  days: TimecardDayDraft[];
  onChange: (nextDays: TimecardDayDraft[]) => void;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function formatDateWithWeekday(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(
    Number.parseInt(m[1], 10),
    Number.parseInt(m[2], 10) - 1,
    Number.parseInt(m[3], 10)
  );
  return `${WEEKDAYS[d.getDay()]} ${m[2]}/${m[3]}`;
}

function resizeDataUrlIfNeeded(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(dataUrl);
    img.onload = () => {
      const maxSide = 1800;
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (w <= maxSide && h <= maxSide) {
        resolve(dataUrl);
        return;
      }
      const scale = maxSide / Math.max(w, h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.src = dataUrl;
  });
}

function ClockIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="timecard-icon"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export function TimecardPanel({
  employeeName,
  periodStart,
  periodEnd,
  days,
  onChange,
}: TimecardPanelProps) {
  const { toast } = useFeedback();
  const modalRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [draftDays, setDraftDays] = useState<TimecardDayDraft[]>(days);
  const [photo, setPhoto] = useState<{ dataUrl: string; fileName: string } | null>(
    null
  );
  const [photoZoomed, setPhotoZoomed] = useState(false);
  const [showPhoneModal, setShowPhoneModal] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);

  // Sync draft when modal is closed and parent period dates change
  useEffect(() => {
    if (!modalOpen) {
      setDraftDays(days);
    }
  }, [days, modalOpen]);

  function openEditor() {
    setDraftDays(days.map((d) => ({ ...d })));
    setOcrError(null);
    setModalOpen(true);
  }

  function handleCancel() {
    setModalOpen(false);
    setOcrError(null);
    setPhotoZoomed(false);
  }

  function handleApply() {
    onChange(draftDays);
    setModalOpen(false);
    setOcrError(null);
    setPhotoZoomed(false);
  }

  useEscapeKey(modalOpen && !showPhoneModal, handleCancel);
  useModalAutoFocus(modalOpen && !showPhoneModal, modalRef);

  const outerSummary = summarizeTimecard(days);
  const filledDays = days.filter((d) => d.timeIn.trim() || d.timeOut.trim()).length;
  const draftSummary = summarizeTimecard(draftDays);

  function updateTimeField(
    idx: number,
    field: "timeIn" | "timeOut",
    rawValue: string
  ) {
    setDraftDays((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const updated: TimecardDayDraft = {
          ...row,
          [field]: rawValue,
          ocrWarning: undefined,
        };
        if (!updated.lunchOverridden) {
          const inMin = parseTimeToMinutes(updated.timeIn);
          const outMin = parseTimeToMinutes(updated.timeOut);
          updated.deductLunch = shouldAutoDeductLunch(inMin, outMin);
        }
        return updated;
      })
    );
  }

  function formatOnBlur(idx: number, field: "timeIn" | "timeOut") {
    const row = draftDays[idx];
    if (!row) return;
    const raw = row[field].trim();
    if (!raw) return;
    const mins = parseTimeToMinutes(raw);
    if (mins === null) return;
    const formatted = formatMinutesToTime(mins);
    if (formatted !== row[field]) {
      updateTimeField(idx, field, formatted);
    }
  }

  function toggleLunch(idx: number, checked: boolean) {
    setDraftDays((prev) =>
      prev.map((row, i) =>
        i === idx ? { ...row, deductLunch: checked, lunchOverridden: true } : row
      )
    );
  }

  function clearAll() {
    setDraftDays((prev) => prev.map((d) => createEmptyTimecardDay(d.workDate)));
    setOcrError(null);
  }

  async function acceptPhotoFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === "string") {
        const resized = await resizeDataUrlIfNeeded(reader.result);
        setPhoto({ dataUrl: resized, fileName: file.name || "timecard.jpg" });
        setPhotoZoomed(false);
        setOcrError(null);
        if (!modalOpen) {
          setDraftDays(days.map((d) => ({ ...d })));
          setModalOpen(true);
        }
      }
    };
    reader.readAsDataURL(file);
  }

  function handlePaste(e: ClipboardEvent<HTMLDivElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void acceptPhotoFile(file);
          toast.info("Pasted timecard photo.");
          return;
        }
      }
    }
  }

  async function handleRunOcr() {
    if (!photo) return;
    setOcrError(null);
    setOcrBusy(true);
    try {
      const db = await getDb();
      const config = await loadOcrSettings(db);
      const periodDates = draftDays.map((d) => d.workDate);
      const rows = await recognizeTimecardImage({
        imageDataUrl: photo.dataUrl,
        periodStart,
        periodEnd,
        periodDates,
        config,
      });

      const byDate = new Map(rows.map((r) => [r.workDate, r]));
      setDraftDays((prev) =>
        prev.map((d) => {
          const match = byDate.get(d.workDate);
          if (!match) return d;
          const inMin = parseTimeToMinutes(match.timeIn);
          const outMin = parseTimeToMinutes(match.timeOut);
          return {
            ...d,
            timeIn: match.timeIn,
            timeOut: match.timeOut,
            deductLunch: shouldAutoDeductLunch(inMin, outMin),
            lunchOverridden: false,
            ocrWarning: match.warning ?? undefined,
          };
        })
      );
      toast.success(
        `Extracted ${rows.length} day(s) from timecard photo. Please verify highlighted rows.`
      );
    } catch (err) {
      setOcrError(err instanceof Error ? err.message : String(err));
    } finally {
      setOcrBusy(false);
    }
  }

  const applyHoursLabel = (draftSummary.totalHundredths / 100).toFixed(2);

  return (
    <div className="timecard-bar" onPaste={handlePaste}>
      <div className="timecard-bar-left">
        <div className="timecard-bar-title">
          <ClockIcon />
          <span>Timecard</span>
          {filledDays > 0 && (
            <span className="pill">
              {filledDays} day{filledDays > 1 ? "s" : ""} ·{" "}
              {(outerSummary.totalHundredths / 100).toFixed(2)} hrs
            </span>
          )}
          {outerSummary.overtimeHundredths > 0 && (
            <span className="badge-warn">
              OT: {(outerSummary.overtimeHundredths / 100).toFixed(2)} hrs
            </span>
          )}
          {outerSummary.hasErrors && (
            <span className="badge-error">Missing / Invalid Punch</span>
          )}
          {!outerSummary.hasErrors && outerSummary.hasWarnings && (
            <span className="badge-warn">Confirm Lunch</span>
          )}
        </div>
        <p className="timecard-bar-hint">
          {filledDays > 0
            ? `${formatWorkedMinutes(outerSummary.totalMinutes)} total · Regular ${(
                outerSummary.regularHundredths / 100
              ).toFixed(2)} hrs · OT ${(outerSummary.overtimeHundredths / 100).toFixed(
                2
              )} hrs`
            : "Scan a paper card or enter daily IN / OUT to auto-calculate hours"}
        </p>
      </div>

      <div className="timecard-bar-actions">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setShowPhoneModal(true)}
        >
          Scan with Phone
        </button>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={openEditor}
        >
          {filledDays > 0 ? "Edit Timecard" : "Enter Daily Hours"}
        </button>
      </div>

      {modalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Weekly Timecard — ${employeeName}`}
          onPaste={handlePaste}
          onClick={(e) => {
            if (e.target === e.currentTarget && !showPhoneModal) handleCancel();
          }}
        >
          <div
            className="modal-panel modal-form modal-form-wide"
            ref={modalRef}
            style={{ maxWidth: photo ? 960 : 780 }}
          >
            <div className="modal-header">
              <div>
                <h2>Weekly Timecard — {employeeName}</h2>
                <p className="muted small">
                  {periodStart} – {periodEnd} · Auto-deducts 30m lunch when IN &lt; 12:00 PM
                  &amp; OUT &gt; 12:30 PM · Auto-splits &gt;40h/week overtime
                </p>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Close"
                onClick={handleCancel}
              >
                ✕
              </button>
            </div>

            <div className="modal-body-scroll">
              {ocrError && <div className="banner banner-error">{ocrError}</div>}

              {!photo && (
                <div className="timecard-drop-bar">
                  <div className="timecard-drop-text">
                    <strong>Have a paper timecard?</strong>
                    <span className="muted small">
                      Scan or upload a photo to auto-fill punches, press <code>⌘V</code> to
                      paste — or type IN / OUT directly below.
                    </span>
                  </div>
                  <div className="button-group" style={{ flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowPhoneModal(true)}
                    >
                      Scan with Phone
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Upload Photo
                    </button>
                  </div>
                </div>
              )}

              <div className={photo ? "timecard-split" : ""}>
                {photo && (
                  <div className="timecard-photo-pane">
                    <img
                      src={photo.dataUrl}
                      alt="Timecard preview"
                      className={`timecard-photo-img ${photoZoomed ? "zoomed" : ""}`}
                      onClick={() => setPhotoZoomed((z) => !z)}
                    />
                    <span className="muted small timecard-photo-caption">
                      <strong>{photo.fileName}</strong> · Click photo to{" "}
                      {photoZoomed ? "fit" : "zoom"}
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ width: "100%" }}
                      disabled={ocrBusy}
                      onClick={() => void handleRunOcr()}
                    >
                      {ocrBusy ? "Reading Timecard..." : "Auto-Fill with AI OCR"}
                    </button>
                    <div className="timecard-photo-links">
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setShowPhoneModal(true)}
                      >
                        Rescan
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => {
                          setPhoto(null);
                          setPhotoZoomed(false);
                          setOcrError(null);
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                )}

                <div className="timecard-table-pane">
                  <div className="table-scroll">
                    <table className="data-table timecard-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>IN</th>
                          <th>OUT</th>
                          <th style={{ textAlign: "center" }}>Lunch (-30m)</th>
                          <th className="num-col">Worked</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {draftDays.map((day, idx) => {
                          const ev = evaluateTimecardDay(day);
                          const rowClass = ev.error
                            ? "timecard-row-error"
                            : ev.ambiguousLunch || ev.ocrWarning
                              ? "timecard-row-warn"
                              : "";
                          return (
                            <tr key={day.workDate} className={rowClass}>
                              <td className="mono-num" style={{ whiteSpace: "nowrap" }}>
                                {formatDateWithWeekday(day.workDate)}
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="timecard-input"
                                  placeholder="804a"
                                  value={day.timeIn}
                                  onChange={(e) =>
                                    updateTimeField(idx, "timeIn", e.target.value)
                                  }
                                  onBlur={() => formatOnBlur(idx, "timeIn")}
                                />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="timecard-input"
                                  placeholder="331p"
                                  value={day.timeOut}
                                  onChange={(e) =>
                                    updateTimeField(idx, "timeOut", e.target.value)
                                  }
                                  onBlur={() => formatOnBlur(idx, "timeOut")}
                                />
                              </td>
                              <td style={{ textAlign: "center" }}>
                                <input
                                  type="checkbox"
                                  checked={day.deductLunch}
                                  onChange={(e) => toggleLunch(idx, e.target.checked)}
                                  aria-label={`Deduct 30 min lunch for ${day.workDate}`}
                                />
                              </td>
                              <td
                                className="num-col mono-num"
                                style={{ whiteSpace: "nowrap" }}
                              >
                                {ev.workedMinutes > 0
                                  ? `${formatWorkedMinutes(ev.workedMinutes)} (${(
                                      ev.workedMinutes / 60
                                    ).toFixed(2)})`
                                  : "—"}
                              </td>
                              <td>
                                {ev.error ? (
                                  <span className="badge-error">{ev.error}</span>
                                ) : ev.ocrWarning ? (
                                  <span className="badge-warn">{ev.ocrWarning}</span>
                                ) : ev.ambiguousLunch ? (
                                  <span className="badge-warn">
                                    Early out — confirm lunch
                                  </span>
                                ) : (
                                  <span className="muted small">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="totals-strip" style={{ marginTop: 10 }}>
                    <span>
                      Total: <strong>{formatWorkedMinutes(draftSummary.totalMinutes)}</strong>{" "}
                      (<strong>{applyHoursLabel} hrs</strong>)
                    </span>
                    <span>
                      Regular:{" "}
                      <strong>{(draftSummary.regularHundredths / 100).toFixed(2)} hrs</strong>
                    </span>
                    <span>
                      Overtime (&gt;40h/week):{" "}
                      <strong>{(draftSummary.overtimeHundredths / 100).toFixed(2)} hrs</strong>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="form-actions modal-footer-actions timecard-modal-footer">
              <button type="button" className="btn btn-ghost" onClick={clearAll}>
                Clear All
              </button>
              <div className="button-group">
                <button type="button" className="btn" onClick={handleCancel}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleApply}
                >
                  Apply {applyHoursLabel} hrs
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={(e) => {
          void acceptPhotoFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {showPhoneModal && (
        <PhoneScanModal
          employeeName={employeeName}
          onPhotoReceived={(received) => {
            setPhoto(received);
            setPhotoZoomed(false);
            setOcrError(null);
            if (!modalOpen) {
              setDraftDays(days.map((d) => ({ ...d })));
              setModalOpen(true);
            }
            setShowPhoneModal(false);
          }}
          onClose={() => setShowPhoneModal(false)}
        />
      )}
    </div>
  );
}
