import { useEffect, useState } from "react";
import type { Update } from "@tauri-apps/plugin-updater";
import { checkForUpdate, installUpdate, type UpdateProgress } from "../updater/updater";
import { useFeedback } from "./FeedbackProvider";

export function UpdateBanner() {
  const { toast } = useFeedback();
  const [update, setUpdate] = useState<Update | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      checkForUpdate()
        .then((found) => {
          if (!cancelled && found) {
            setUpdate(found);
          }
        })
        .catch((err) => {
          console.warn("Silent update check failed:", err);
        });
    }, 3000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  if (!update || dismissed) {
    return null;
  }

  async function handleInstall() {
    if (!update || installing) return;
    setInstalling(true);
    try {
      await installUpdate(update, (p) => setProgress(p));
    } catch (err) {
      setInstalling(false);
      setProgress(null);
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  const statusText = installing
    ? progress?.stage === "relaunching"
      ? "Restarting..."
      : progress?.stage === "installing"
      ? "Installing update..."
      : progress?.percent !== null && progress?.percent !== undefined
      ? `Downloading update... ${progress.percent}%`
      : "Downloading update..."
    : `Version ${update.version} is available`;

  return (
    <div className="banner banner-info update-banner" role="status" aria-live="polite">
      <div className="update-banner-row">
        <div className="update-banner-text">
          <strong>{statusText}</strong>
          {update.body && !installing && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowNotes((v) => !v)}
            >
              {showNotes ? "Hide release notes" : "Release notes"}
            </button>
          )}
        </div>
        <div className="update-banner-actions">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => void handleInstall()}
            disabled={installing}
          >
            {installing ? "Updating..." : "Update & Restart"}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setDismissed(true)}
            disabled={installing}
          >
            Later
          </button>
        </div>
      </div>
      {installing && progress?.percent !== null && progress?.percent !== undefined && (
        <div className="update-progress-track" aria-hidden="true">
          <div
            className="update-progress-fill"
            style={{ width: `${progress.percent}%` }}
          />
        </div>
      )}
      {showNotes && update.body && (
        <pre className="update-release-notes">{update.body}</pre>
      )}
    </div>
  );
}
