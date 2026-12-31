import { readFile } from "@tauri-apps/plugin-fs";
import { isTauriRuntime } from "../db/client";

export type SupportedImageMime = "image/png" | "image/jpeg";

export interface LoadedSignatureImage {
  bytes: Uint8Array;
  mime: SupportedImageMime;
}

export interface OptimizeImageOptions {
  maxWidth?: number;
  maxHeight?: number;
  maxBytes?: number;
}

export const MAX_RAW_IMAGE_BYTES = 10 * 1024 * 1024;
export const DEFAULT_MAX_WIDTH = 800;
export const DEFAULT_MAX_HEIGHT = 400;
export const PASSTHROUGH_MAX_BYTES = 250 * 1024;

const DATA_URL_PREFIX_RE = /^data:image\/(png|jpe?g);base64,/i;
const DATA_URL_FULL_RE = /^data:image\/(png|jpe?g);base64,([a-z0-9+/=\s]+)$/i;
const BASE64_CHUNK_SIZE = 8192;

export function isImageDataUrl(
  value: string | null | undefined
): value is `data:image/${string}` {
  return typeof value === "string" && DATA_URL_PREFIX_RE.test(value.trim());
}

export function detectImageMime(
  fileNameOrPath: string,
  explicitType?: string
): SupportedImageMime {
  const normalizedType = explicitType?.trim().toLowerCase();
  if (normalizedType === "image/jpeg" || normalizedType === "image/jpg") {
    return "image/jpeg";
  }
  if (normalizedType === "image/png") {
    return "image/png";
  }
  const lower = fileNameOrPath.trim().toLowerCase();
  return lower.endsWith(".jpg") || lower.endsWith(".jpeg")
    ? "image/jpeg"
    : "image/png";
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof btoa === "function") {
    let binary = "";
    for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
      const slice = bytes.subarray(i, i + BASE64_CHUNK_SIZE);
      binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
  }
  const maybeBuffer = (globalThis as { Buffer?: { from(data: Uint8Array): { toString(enc: string): string } } }).Buffer;
  if (maybeBuffer) {
    return maybeBuffer.from(bytes).toString("base64");
  }
  throw new Error("Base64 encoding is not supported in this runtime.");
}

function base64ToUint8(base64: string): Uint8Array | null {
  try {
    if (typeof atob === "function") {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    }
    const maybeBuffer = (
      globalThis as {
        Buffer?: { from(data: string, enc: string): Uint8Array };
      }
    ).Buffer;
    if (maybeBuffer) {
      const buf = maybeBuffer.from(base64, "base64");
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    return null;
  } catch {
    return null;
  }
}

export function encodeBytesToDataUrl(
  bytes: Uint8Array,
  mime: SupportedImageMime
): string {
  return `data:${mime};base64,${uint8ToBase64(bytes)}`;
}

export function decodeImageDataUrl(
  dataUrl: string
): LoadedSignatureImage | null {
  const match = dataUrl.trim().match(DATA_URL_FULL_RE);
  if (!match) {
    return null;
  }
  const subtype = match[1].toLowerCase();
  const payload = match[2].replace(/\s+/g, "");
  if (!payload || payload.length % 4 === 1) {
    return null;
  }
  const mime: SupportedImageMime =
    subtype === "jpg" || subtype === "jpeg" ? "image/jpeg" : "image/png";
  const bytes = base64ToUint8(payload);
  if (!bytes || bytes.byteLength === 0) {
    return null;
  }
  return { bytes, mime };
}

function loadHtmlImage(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error("Could not decode the selected image file."));
    img.src = objectUrl;
  });
}

export async function optimizeImageBytesToDataUrl(
  bytes: Uint8Array,
  mime: SupportedImageMime,
  options?: OptimizeImageOptions
): Promise<string> {
  if (bytes.byteLength === 0) {
    throw new Error("The selected image file is empty.");
  }
  if (bytes.byteLength > MAX_RAW_IMAGE_BYTES) {
    throw new Error("Image file is too large (maximum 10 MB).");
  }

  const maxWidth = options?.maxWidth ?? DEFAULT_MAX_WIDTH;
  const maxHeight = options?.maxHeight ?? DEFAULT_MAX_HEIGHT;
  const maxBytes = options?.maxBytes ?? PASSTHROUGH_MAX_BYTES;

  const bufferCopy = new Uint8Array(bytes);
  const blob = new Blob([bufferCopy], { type: mime });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await loadHtmlImage(objectUrl);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (width <= 0 || height <= 0) {
      throw new Error("The selected image has invalid dimensions.");
    }

    const scale = Math.min(1, maxWidth / width, maxHeight / height);
    if (scale === 1 && bytes.byteLength <= maxBytes) {
      return encodeBytesToDataUrl(bytes, mime);
    }

    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to initialize image canvas.");
    }
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    return mime === "image/png"
      ? canvas.toDataURL("image/png")
      : canvas.toDataURL("image/jpeg", 0.88);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function loadSignatureImage(
  pathOrDataUrl: string | null | undefined
): Promise<LoadedSignatureImage | null> {
  if (!pathOrDataUrl) {
    return null;
  }
  if (isImageDataUrl(pathOrDataUrl)) {
    return decodeImageDataUrl(pathOrDataUrl);
  }
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    const bytes = await readFile(pathOrDataUrl);
    const mime = detectImageMime(pathOrDataUrl);
    return { bytes, mime };
  } catch {
    return null;
  }
}

export async function loadImagePreviewUrl(
  pathOrDataUrl: string | null | undefined
): Promise<string | null> {
  if (!pathOrDataUrl) {
    return null;
  }
  if (isImageDataUrl(pathOrDataUrl)) {
    return pathOrDataUrl;
  }
  const loaded = await loadSignatureImage(pathOrDataUrl);
  if (!loaded) {
    return null;
  }
  return encodeBytesToDataUrl(loaded.bytes, loaded.mime);
}

export function describeStoredImage(
  pathOrDataUrl: string | null | undefined,
  emptyLabel: string
): string {
  if (!pathOrDataUrl) {
    return emptyLabel;
  }
  if (isImageDataUrl(pathOrDataUrl)) {
    return "Stored in database";
  }
  const parts = pathOrDataUrl.split(/[/\\]/);
  return parts[parts.length - 1] || pathOrDataUrl;
}
