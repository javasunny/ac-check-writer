import { useEffect, useRef, useState } from "react";
import { PDFDocument } from "pdf-lib";
import { getDb } from "../db/client";
import { getPayRunDetails, type PayRunDetails } from "../db/payroll";
import { formatPayerCityStateZip, parseCheckRenderSnapshot } from "../db/snapshots";
import type { PayerProfile } from "../db/types";
import { formatWorkedMinutes } from "../payroll/timecard";
import { loadMicrFontBytes } from "../pdf/checkRenderer";
import { renderPayrollChecksPdf } from "../pdf/payrollRenderer";
import { formatCurrency } from "../utils/amountToWords";
import { loadSignatureImage } from "../utils/signatureFile";
import { useEscapeKey } from "../utils/useEscapeKey";
import { useModalAutoFocus } from "../utils/useModalAutoFocus";
import { PdfPreviewModal } from "./PdfPreviewModal";

interface PayRunDetailModalProps {
  payRunId: number;
  activeProfile: PayerProfile;
  onClose: () => void;
}

export function PayRunDetailModal({
  payRunId,
  activeProfile,
  onClose,
}: PayRunDetailModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useModalAutoFocus(true, modalRef);

  const [details, setDetails] = useState<PayRunDetails | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{
    title: string;
    fileName: string;
    bytes: Uint8Array;
  } | null>(null);

  useEscapeKey(!pdfPreview, onClose);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const db = await getDb();
        const res = await getPayRunDetails(db, payRunId);
        if (!cancelled) setDetails(res);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [payRunId]);

  async function handleReprintBatch() {
    if (!details) return;
    const targets = details.paychecks.filter(
      (pc) => pc.is_voided === 0 && pc.renderData !== null
    );
    if (targets.length === 0) {
      setError("No active paychecks available to reprint in this pay run.");
      return;
    }

    setError(null);
    setPrinting(true);
    try {
      const needsMicr = targets.some((t) => (t.print_mode ?? "blank") === "blank");
      const [micrFontBytes, sig, logo] = await Promise.all([
        needsMicr ? loadMicrFontBytes() : Promise.resolve(undefined),
        loadSignatureImage(activeProfile.signature_path),
        loadSignatureImage(activeProfile.logo_path),
      ]);

      const fallbackPayer = {
        type: "company" as const,
        name: activeProfile.name,
        ein: activeProfile.ein || "",
        addressLine1: activeProfile.address_line1,
        addressLine2: activeProfile.address_line2,
        cityStateZip: formatPayerCityStateZip(activeProfile),
        phone: activeProfile.phone,
        voidAfterDays: activeProfile.void_after_days,
      };

      const renderOne = async (pc: (typeof targets)[number]) => {
        const snap = parseCheckRenderSnapshot(pc.render_snapshot_json);
        const payer = snap ? { ...snap.payer, type: "company" as const } : fallbackPayer;
        const bank = snap
          ? snap.bank
          : details.bank
            ? {
                bankName: details.bank.bank_name,
                bankAddress: details.bank.bank_address,
                routingNumber: details.bank.routing_number,
                fractionalNumber: details.bank.fractional_number,
                accountNumber: details.bank.account_number,
              }
            : null;
        if (!bank) {
          throw new Error("Bank account data is missing for this pay run.");
        }
        const printMode = pc.print_mode ?? "blank";
        const layoutKey = pc.layout_key ?? activeProfile.default_layout;
        return renderPayrollChecksPdf({
          layoutKey,
          printMode,
          offsetXPt: activeProfile.offset_x_pt,
          offsetYPt: activeProfile.offset_y_pt,
          payer,
          bank,
          items: [
            {
              ...pc.renderData!,
              checkNumber: pc.check_number ?? pc.renderData!.checkNumber,
              isVoided: false,
            },
          ],
          micrFontBytes: printMode === "blank" ? micrFontBytes : undefined,
          signatureImageBytes: sig?.bytes,
          signatureImageMime: sig?.mime,
          logoImageBytes: logo?.bytes,
          logoImageMime: logo?.mime,
        });
      };

      let bytes: Uint8Array;
      if (targets.length === 1) {
        bytes = await renderOne(targets[0]);
      } else {
        const merged = await PDFDocument.create();
        for (const pc of targets) {
          const partBytes = await renderOne(pc);
          const partDoc = await PDFDocument.load(partBytes);
          const copied = await merged.copyPages(partDoc, partDoc.getPageIndices());
          for (const p of copied) merged.addPage(p);
        }
        bytes = await merged.save();
      }

      setPdfPreview({
        title: `Pay Run #${details.run.id} (${targets.length} active paycheck${targets.length > 1 ? "s" : ""})`,
        fileName: `payroll-run-${details.run.id}-${details.run.pay_date}.pdf`,
        bytes,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPrinting(false);
    }
  }

  const activeCount = details
    ? details.paychecks.filter((p) => p.is_voided === 0).length
    : 0;
  const activeGross = details
    ? details.paychecks
        .filter((p) => p.is_voided === 0)
        .reduce((s, p) => s + p.gross_cents, 0)
    : 0;
  const activeNet = details
    ? details.paychecks
        .filter((p) => p.is_voided === 0)
        .reduce((s, p) => s + p.net_cents, 0)
    : 0;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Pay Run #${payRunId} Details`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !pdfPreview) onClose();
      }}
    >
      <div className="modal-panel modal-form modal-form-wide" ref={modalRef}>
        <div className="modal-header">
          <div>
            <h2>Pay Run #{payRunId}</h2>
            {details && (
              <p className="muted small">
                Period: {details.run.period_start} – {details.run.period_end} · Pay Date:{" "}
                {details.run.pay_date}
                {details.bank ? ` · ${details.bank.bank_name}` : ""}
              </p>
            )}
          </div>
          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="modal-body-scroll">
          {error && <div className="banner banner-error">{error}</div>}
          {!details ? (
            <p className="muted">Loading pay run details...</p>
          ) : (
            <>
              <div className="totals-strip" style={{ marginBottom: 12 }}>
                <span>
                  Active Checks: <strong>{activeCount}</strong> / {details.paychecks.length}
                </span>
                <span>
                  Active Gross: <strong>{formatCurrency(activeGross)}</strong>
                </span>
                <span>
                  Active Net: <strong>{formatCurrency(activeNet)}</strong>
                </span>
              </div>

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Check #</th>
                      <th>Employee</th>
                      <th className="num-col">Gross</th>
                      <th className="num-col">Deductions</th>
                      <th className="num-col">Net</th>
                      <th>Status</th>
                      <th>Timecards</th>
                    </tr>
                  </thead>
                  <tbody>
                    {details.paychecks.map((pc) => {
                      const isExpanded = expandedId === pc.id;
                      return (
                        <>
                          <tr
                            key={pc.id}
                            className={pc.is_voided ? "row-voided" : ""}
                          >
                            <td className="mono-num">{pc.check_number || "—"}</td>
                            <td>
                              <strong>{pc.employee_name}</strong>
                            </td>
                            <td className="num-col">{formatCurrency(pc.gross_cents)}</td>
                            <td className="num-col">
                              {formatCurrency(pc.total_deductions_cents)}
                            </td>
                            <td className="num-col">
                              <strong>{formatCurrency(pc.net_cents)}</strong>
                            </td>
                            <td>
                              <span
                                className={`status-pill status-${
                                  pc.is_voided ? "voided" : pc.check_status ?? "printed"
                                }`}
                              >
                                {pc.is_voided ? "voided" : pc.check_status ?? "printed"}
                              </span>
                            </td>
                            <td>
                              {pc.timecards.length > 0 ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  onClick={() =>
                                    setExpandedId(isExpanded ? null : pc.id)
                                  }
                                >
                                  {isExpanded
                                    ? "Hide"
                                    : `${pc.timecards.length} day(s)`}
                                </button>
                              ) : (
                                <span className="muted small">—</span>
                              )}
                            </td>
                          </tr>
                          {isExpanded && pc.timecards.length > 0 && (
                            <tr key={`tc-${pc.id}`}>
                              <td colSpan={7}>
                                <div className="subcard" style={{ margin: "4px 0" }}>
                                  <table className="data-table">
                                    <thead>
                                      <tr>
                                        <th>Date</th>
                                        <th>IN</th>
                                        <th>OUT</th>
                                        <th>Lunch</th>
                                        <th className="num-col">Worked</th>
                                        <th>Notes</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {pc.timecards.map((tc) => (
                                        <tr key={tc.id}>
                                          <td className="mono-num">{tc.work_date}</td>
                                          <td className="mono-num">{tc.time_in || "—"}</td>
                                          <td className="mono-num">{tc.time_out || "—"}</td>
                                          <td>
                                            {tc.deduct_lunch === 1
                                              ? `-${tc.lunch_minutes}m`
                                              : "—"}
                                          </td>
                                          <td className="num-col mono-num">
                                            {formatWorkedMinutes(tc.worked_minutes)}
                                          </td>
                                          <td>{tc.notes || "—"}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="form-actions modal-footer-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={printing || activeCount === 0}
            onClick={() => void handleReprintBatch()}
          >
            {printing
              ? "Preparing PDF..."
              : `Reprint Active Paychecks (${activeCount})`}
          </button>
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
