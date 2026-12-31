import { describe, expect, it } from "vitest";
import { generateQrMatrix, qrMatrixToSvgPath } from "./qrCode";

describe("qrCode", () => {
  it("generates a valid square matrix with finder patterns in three corners", () => {
    const url = "http://192.168.1.42:51234/u/abc123def456";
    const matrix = generateQrMatrix(url);
    const n = matrix.length;
    expect(n).toBeGreaterThanOrEqual(21);
    expect((n - 17) % 4).toBe(0);
    expect(matrix.every((row) => row.length === n)).toBe(true);

    // Top-left finder center and corners
    expect(matrix[0][0]).toBe(true);
    expect(matrix[0][6]).toBe(true);
    expect(matrix[6][0]).toBe(true);
    expect(matrix[3][3]).toBe(true);
    expect(matrix[1][1]).toBe(false);

    // Top-right finder
    expect(matrix[0][n - 1]).toBe(true);
    expect(matrix[3][n - 4]).toBe(true);

    // Bottom-left finder
    expect(matrix[n - 1][0]).toBe(true);
    expect(matrix[n - 4][3]).toBe(true);
  });

  it("is deterministic and builds a valid SVG path", () => {
    const m1 = generateQrMatrix("http://192.168.0.10:8080/u/test");
    const m2 = generateQrMatrix("http://192.168.0.10:8080/u/test");
    expect(m1).toEqual(m2);
    const path = qrMatrixToSvgPath(m1);
    expect(path.startsWith("M")).toBe(true);
    expect(path).toContain("h1v1h-1z");
  });

  it("writes top-left format info bits in ISO/IEC 18004 order for EC M mask 0", () => {
    // For EC Level M (00) + mask 0 (000), BCH+mask format info is 0x5412 (101010000010010)
    const expected = 0x5412;
    const bitAt = (i: number) => ((expected >>> i) & 1) === 1;
    const m = generateQrMatrix("http://192.168.31.54:63997/u/test");

    // Horizontal strip: (8, 0..5) = bits 14..9, (8, 7) = bit 8, (8, 8) = bit 7
    for (let i = 0; i <= 5; i++) expect(m[8][i]).toBe(bitAt(14 - i));
    expect(m[8][7]).toBe(bitAt(8));
    expect(m[8][8]).toBe(bitAt(7));
    // Vertical strip: (7, 8) = bit 6, (0..5, 8) = bits 0..5
    expect(m[7][8]).toBe(bitAt(6));
    for (let i = 0; i <= 5; i++) expect(m[i][8]).toBe(bitAt(i));
  });
});
