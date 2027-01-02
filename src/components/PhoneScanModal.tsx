import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useEffect, useMemo, useRef, useState } from "react";
import { useFeedback } from "./FeedbackProvider";
import { isTauriRuntime } from "../db/client";
import { generateQrMatrix, qrMatrixToSvgPath } from "../utils/qrCode";
import { useEscapeKey } from "../utils/useEscapeKey";
import { useModalAutoFocus } from "../utils/useModalAutoFocus";

interface LanUploadSessionInfo {
  url: string;
  port: number;
  token: string;
  candidate_ips?: string[];
  expires_in_secs: number;
}

interface TimecardPhotoPayload {
  fileName: string;
  mime: string;
  dataBase64: string;
}

interface PhoneScanModalProps {
  employeeName: string;
  onPhotoReceived: (photo: { dataUrl: string; fileName: string }) => void;
  onClose: () => void;
}

export function PhoneScanModal({
  employeeName,
  onPhotoReceived,
  onClose,
}: PhoneScanModalProps) {
  const { toast } = useFeedback();
  const modalRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  useEscapeKey(true, onClose);
  useModalAutoFocus(true, modalRef);

  const inTauri = isTauriRuntime();
  const [session, setSession] = useState<LanUploadSessionInfo | null>(null);
  const [selectedIp, setSelectedIp] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [receivedCount, setReceivedCount] = useState(0);

  useEffect(() => {
    if (!inTauri) return;
    let active = true;
    let sessionToken: string | null = null;
    let unlisten: UnlistenFn | null = null;

    void (async () => {
      try {
        unlisten = await listen<TimecardPhotoPayload>(
          "timecard-photo-received",
          (event) => {
            if (!active) return;
            const { fileName, mime, dataBase64 } = event.payload;
            const safeMime =
              mime === "image/png" || mime === "image/jpeg" ? mime : "image/jpeg";
            const dataUrl = `data:${safeMime};base64,${dataBase64}`;
            setReceivedCount((c) => c + 1);
            toast.success(`Received photo: ${fileName || "timecard.jpg"}`);
            onPhotoReceived({ dataUrl, fileName: fileName || "timecard.jpg" });
          }
        );

        const info = await invoke<LanUploadSessionInfo>("start_lan_upload_session");
        if (!active) {
          void invoke("stop_lan_upload_session", { token: info.token }).catch(() => {});
          return;
        }
        sessionToken = info.token;
        setSession(info);
        if (info.candidate_ips && info.candidate_ips.length > 0) {
          setSelectedIp(info.candidate_ips[0]);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();

    return () => {
      active = false;
      if (unlisten) unlisten();
      if (sessionToken) {
        void invoke("stop_lan_upload_session", { token: sessionToken }).catch(() => {});
      }
    };
  }, [inTauri]);

  const activeUrl = useMemo(() => {
    if (!session) return "";
    if (selectedIp) {
      return `http://${selectedIp}:${session.port}/u/${session.token}`;
    }
    return session.url;
  }, [session, selectedIp]);

  const qrSvg = useMemo(() => {
    if (!activeUrl) return null;
    try {
      const matrix = generateQrMatrix(activeUrl);
      const quiet = 2;
      const viewSize = matrix.length + quiet * 2;
      return {
        viewBox: `0 0 ${viewSize} ${viewSize}`,
        path: qrMatrixToSvgPath(matrix, quiet),
      };
    } catch {
      return null;
    }
  }, [activeUrl]);

  function handleFallbackFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onPhotoReceived({ dataUrl: reader.result, fileName: file.name });
        onClose();
      }
    };
    reader.readAsDataURL(file);
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Scan Timecard with Phone"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel modal-compact" ref={modalRef} style={{ maxWidth: 460 }}>
        <div className="modal-header">
          <div>
            <h2>Scan Timecard — {employeeName}</h2>
            <p className="muted small">
              Local Wi-Fi direct upload (no cloud relay).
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

        <div className="modal-body-scroll" style={{ textAlign: "center" }}>
          {error && <div className="banner banner-error">{error}</div>}

          {!inTauri ? (
            <div className="empty-state">
              <p className="muted">
                Phone LAN QR upload requires the desktop app. In browser preview
                mode, select a photo file directly below.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => fileInputRef.current?.click()}
              >
                Choose Photo File
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={(e) => handleFallbackFile(e.target.files?.[0])}
              />
            </div>
          ) : session && qrSvg ? (
            <div className="qr-scan-body">
              <div className="qr-box">
                <svg
                  viewBox={qrSvg.viewBox}
                  width={220}
                  height={220}
                  role="img"
                  aria-label="QR code for phone timecard upload"
                  shapeRendering="crispEdges"
                >
                  <rect width="100%" height="100%" fill="#ffffff" />
                  <path d={qrSvg.path} fill="#111827" />
                </svg>
              </div>
              <p className="small muted" style={{ marginTop: 10 }}>
                1. Connect your phone to the same Wi-Fi network as this computer.
                <br />
                2. Scan the QR code with your phone camera and snap the timecard.
              </p>
              {session.candidate_ips && session.candidate_ips.length > 1 && (
                <label className="field" style={{ width: "100%", marginTop: 8, textAlign: "left" }}>
                  <span className="small">Network Interface (LAN IP)</span>
                  <select
                    value={selectedIp}
                    onChange={(e) => setSelectedIp(e.target.value)}
                  >
                    {session.candidate_ips.map((ip) => (
                      <option key={ip} value={ip}>
                        {ip}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <code className="qr-url-code">{activeUrl}</code>
              {receivedCount > 0 && (
                <div className="banner banner-success" style={{ marginTop: 12 }}>
                  Received {receivedCount} photo{receivedCount > 1 ? "s" : ""}. You
                  can close this window or scan another.
                </div>
              )}
            </div>
          ) : (
            <p className="muted">Starting temporary local upload server...</p>
          )}
        </div>

        <div className="form-actions modal-footer-actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
