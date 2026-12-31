import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { isTauriRuntime } from "../db/client";
import { useEscapeKey } from "../utils/useEscapeKey";

interface PdfPreviewModalProps {
  title: string;
  fileName: string;
  pdfBytes: Uint8Array;
  onClose: () => void;
}

export function PdfPreviewModal({
  title,
  fileName,
  pdfBytes,
  onClose,
}: PdfPreviewModalProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEscapeKey(true, onClose);

  useEffect(() => {
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const blob = new Blob([copy], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [pdfBytes]);

  async function handlePrint() {
    setErrorMessage(null);
    setStatusMessage(null);

    if (isTauriRuntime()) {
      setPrinting(true);
      try {
        const mode = await invoke<string>("print_pdf", {
          fileName,
          bytes: Array.from(pdfBytes),
        });
        if (mode !== "native") {
          setStatusMessage(
            "Opened PDF in system viewer — press ⌘P (or Ctrl+P) and choose Actual Size (100%) to print."
          );
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      } finally {
        setPrinting(false);
      }
      return;
    }

    if (blobUrl) {
      const printWin = window.open(blobUrl, "_blank");
      if (printWin) {
        let triggered = false;
        const triggerPrint = () => {
          if (triggered) return;
          triggered = true;
          try {
            printWin.focus();
            printWin.print();
          } catch {
            // Viewer may restrict scripted print; user can print from the new tab
          }
        };
        printWin.addEventListener("load", triggerPrint, { once: true });
        window.setTimeout(triggerPrint, 500);
        setStatusMessage(
          "Opened PDF in a new tab — select Actual Size (100%) in the print dialog."
        );
        return;
      }
    }

    const win = iframeRef.current?.contentWindow;
    if (!win) {
      setErrorMessage(
        "Direct printing is unavailable in this view. Click Save PDF and print from your system PDF viewer at 100% scale."
      );
      return;
    }
    try {
      win.focus();
      win.print();
      setStatusMessage(
        "If the print dialog did not open, use the print icon inside the PDF viewer or click Save PDF."
      );
    } catch {
      setErrorMessage(
        "Could not open the print dialog directly. Please use Save PDF and print from Preview / Acrobat at Actual Size (100%)."
      );
    }
  }

  async function handleSavePdf() {
    setErrorMessage(null);
    setStatusMessage(null);

    if (isTauriRuntime()) {
      try {
        const dest = await save({
          defaultPath: fileName,
          filters: [{ name: "PDF Document", extensions: ["pdf"] }],
        });
        if (!dest) return;
        await writeFile(dest, pdfBytes);
        setStatusMessage(`Saved PDF to ${dest}`);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    if (blobUrl) {
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = fileName;
      a.click();
      setStatusMessage(`Downloaded ${fileName}`);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-panel modal-wide">
        <div className="modal-header">
          <div>
            <h2>{title}</h2>
            <p className="print-tip">
              Print Tip: Select <strong>Actual Size (100% Scale)</strong> in the
              print dialog — do NOT use Fit to Page.
            </p>
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={printing}
              onClick={() => void handlePrint()}
            >
              {printing ? "Opening..." : "Print"}
            </button>
            <button type="button" className="btn" onClick={() => void handleSavePdf()}>
              Save PDF
            </button>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        {statusMessage && <div className="banner banner-ok">{statusMessage}</div>}
        {errorMessage && <div className="banner banner-error">{errorMessage}</div>}

        <div className="pdf-frame-wrap">
          {blobUrl ? (
            <iframe
              ref={iframeRef}
              title={title}
              src={blobUrl}
              className="pdf-frame"
            />
          ) : (
            <p className="muted">Preparing PDF preview...</p>
          )}
        </div>
      </div>
    </div>
  );
}
