import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { isTauriRuntime } from "../db/client";

export interface UpdateProgress {
  downloaded: number;
  total: number | null;
  percent: number | null;
  stage: "downloading" | "installing" | "relaunching";
}

export async function checkForUpdate(): Promise<Update | null> {
  if (!isTauriRuntime() || import.meta.env.DEV) {
    return null;
  }
  return await check();
}

export async function installUpdate(
  update: Update,
  onProgress?: (progress: UpdateProgress) => void
): Promise<void> {
  let total: number | null = null;
  let downloaded = 0;

  await update.downloadAndInstall((event) => {
    if (event.event === "Started") {
      total = event.data.contentLength ?? null;
      downloaded = 0;
      onProgress?.({
        downloaded,
        total,
        percent: total && total > 0 ? 0 : null,
        stage: "downloading",
      });
    } else if (event.event === "Progress") {
      downloaded += event.data.chunkLength;
      const percent =
        total && total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null;
      onProgress?.({
        downloaded,
        total,
        percent,
        stage: "downloading",
      });
    } else if (event.event === "Finished") {
      onProgress?.({
        downloaded,
        total,
        percent: 100,
        stage: "installing",
      });
    }
  });

  onProgress?.({
    downloaded,
    total,
    percent: 100,
    stage: "relaunching",
  });
  await relaunch();
}
