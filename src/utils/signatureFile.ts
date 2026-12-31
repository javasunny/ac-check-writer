import { readFile } from "@tauri-apps/plugin-fs";
import { isTauriRuntime } from "../db/client";

export interface LoadedSignatureImage {
  bytes: Uint8Array;
  mime: "image/png" | "image/jpeg";
}

export async function loadSignatureImage(
  path: string | null | undefined
): Promise<LoadedSignatureImage | null> {
  if (!path || !isTauriRuntime()) {
    return null;
  }
  try {
    const bytes = await readFile(path);
    const lower = path.toLowerCase();
    const mime: "image/png" | "image/jpeg" =
      lower.endsWith(".jpg") || lower.endsWith(".jpeg")
        ? "image/jpeg"
        : "image/png";
    return { bytes, mime };
  } catch {
    return null;
  }
}
