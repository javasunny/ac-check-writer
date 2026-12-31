import { describe, expect, it } from "vitest";
import {
  decodeImageDataUrl,
  describeStoredImage,
  detectImageMime,
  encodeBytesToDataUrl,
  isImageDataUrl,
  loadSignatureImage,
} from "./signatureFile";

const SAMPLE_PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const SAMPLE_JPEG_BYTES = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70]);

describe("signatureFile utilities", () => {
  describe("isImageDataUrl", () => {
    it("accepts valid PNG, JPG, and JPEG base64 data URLs", () => {
      expect(isImageDataUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
      expect(isImageDataUrl("data:image/jpeg;base64,/9j/4AAQ")).toBe(true);
      expect(isImageDataUrl("data:image/jpg;base64,/9j/4AAQ")).toBe(true);
      expect(isImageDataUrl("  DATA:IMAGE/PNG;BASE64,iVBORw0KGgo=  ")).toBe(true);
    });

    it("rejects unsupported MIME types, legacy paths, and empty values", () => {
      expect(isImageDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
      expect(isImageDataUrl("data:image/png,raw")).toBe(false);
      expect(isImageDataUrl("/Users/alice/logo.png")).toBe(false);
      expect(isImageDataUrl("C:\\Users\\alice\\sig.jpg")).toBe(false);
      expect(isImageDataUrl("")).toBe(false);
      expect(isImageDataUrl(null)).toBe(false);
      expect(isImageDataUrl(undefined)).toBe(false);
    });
  });

  describe("detectImageMime", () => {
    it("prefers explicit MIME type and falls back to file extension", () => {
      expect(detectImageMime("logo.png", "image/jpeg")).toBe("image/jpeg");
      expect(detectImageMime("logo.jpg", "image/png")).toBe("image/png");
      expect(detectImageMime("logo.jpeg", "")).toBe("image/jpeg");
      expect(detectImageMime("logo.JPG")).toBe("image/jpeg");
      expect(detectImageMime("logo.png")).toBe("image/png");
      expect(detectImageMime("logo")).toBe("image/png");
    });
  });

  describe("encodeBytesToDataUrl / decodeImageDataUrl", () => {
    it("round-trips PNG and JPEG bytes accurately", () => {
      const pngUrl = encodeBytesToDataUrl(SAMPLE_PNG_BYTES, "image/png");
      expect(pngUrl.startsWith("data:image/png;base64,")).toBe(true);
      const pngDecoded = decodeImageDataUrl(pngUrl);
      expect(pngDecoded).not.toBeNull();
      expect(pngDecoded?.mime).toBe("image/png");
      expect(pngDecoded?.bytes).toEqual(SAMPLE_PNG_BYTES);

      const jpgUrl = encodeBytesToDataUrl(SAMPLE_JPEG_BYTES, "image/jpeg");
      expect(jpgUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
      const jpgDecoded = decodeImageDataUrl(jpgUrl);
      expect(jpgDecoded).not.toBeNull();
      expect(jpgDecoded?.mime).toBe("image/jpeg");
      expect(jpgDecoded?.bytes).toEqual(SAMPLE_JPEG_BYTES);
    });

    it("normalizes image/jpg subtype to image/jpeg", () => {
      const base64 = encodeBytesToDataUrl(SAMPLE_JPEG_BYTES, "image/jpeg").split(",")[1];
      const decoded = decodeImageDataUrl(`data:image/jpg;base64,${base64}`);
      expect(decoded?.mime).toBe("image/jpeg");
      expect(decoded?.bytes).toEqual(SAMPLE_JPEG_BYTES);
    });

    it("returns null for malformed data URLs", () => {
      expect(decodeImageDataUrl("not-a-data-url")).toBeNull();
      expect(decodeImageDataUrl("data:image/png;base64,")).toBeNull();
      expect(decodeImageDataUrl("data:image/png;base64,!!!invalid!!!")).toBeNull();
      expect(decodeImageDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    });
  });

  describe("loadSignatureImage", () => {
    it("decodes data URLs without Tauri runtime", async () => {
      const dataUrl = encodeBytesToDataUrl(SAMPLE_PNG_BYTES, "image/png");
      const loaded = await loadSignatureImage(dataUrl);
      expect(loaded).not.toBeNull();
      expect(loaded?.mime).toBe("image/png");
      expect(loaded?.bytes).toEqual(SAMPLE_PNG_BYTES);
    });

    it("returns null for empty values and legacy paths outside Tauri", async () => {
      expect(await loadSignatureImage(null)).toBeNull();
      expect(await loadSignatureImage("")).toBeNull();
      expect(await loadSignatureImage("/tmp/missing-logo.png")).toBeNull();
    });
  });

  describe("describeStoredImage", () => {
    it("returns friendly labels for stored, legacy, and empty values", () => {
      const dataUrl = encodeBytesToDataUrl(SAMPLE_PNG_BYTES, "image/png");
      expect(describeStoredImage(dataUrl, "No logo selected")).toBe("Stored in database");
      expect(describeStoredImage("/Users/alice/company-logo.png", "No logo selected")).toBe(
        "company-logo.png"
      );
      expect(describeStoredImage("C:\\Users\\alice\\signature.jpg", "No signature selected")).toBe(
        "signature.jpg"
      );
      expect(describeStoredImage("", "No logo selected")).toBe("No logo selected");
      expect(describeStoredImage(null, "No signature selected")).toBe("No signature selected");
    });
  });
});
