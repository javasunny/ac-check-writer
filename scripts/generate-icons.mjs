import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = process.cwd();
const PUBLIC_SVG = path.join(ROOT, "public", "icon.svg");
const ICONS_DIR = path.join(ROOT, "src-tauri", "icons");

const ICON_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="1024" height="1024" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="tileBg" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#d8f0df"/>
      <stop offset="100%" stop-color="#9fcfa9"/>
    </linearGradient>
    <linearGradient id="checkBg" x1="8" y1="16" x2="56" y2="48" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#f5fbf6"/>
      <stop offset="100%" stop-color="#d9eee0"/>
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="60" height="60" rx="14" fill="url(#tileBg)" stroke="#2e6b46" stroke-width="1.5"/>
  <rect x="7" y="18.5" width="50" height="30" rx="4" fill="#1e4c30" fill-opacity="0.16"/>
  <rect x="7" y="17" width="50" height="30" rx="4" fill="url(#checkBg)" stroke="#3e7e57" stroke-width="1.5"/>
  <rect x="12" y="22" width="16" height="2.4" rx="1.2" fill="#2c6744"/>
  <rect x="12" y="26.2" width="11" height="1.8" rx="0.9" fill="#5e9975"/>
  <rect x="42" y="22" width="10" height="2.4" rx="1.2" fill="#2c6744"/>
  <rect x="39" y="26.2" width="13" height="1.8" rx="0.9" fill="#77ae8b"/>
  <line x1="12" y1="33.2" x2="36" y2="33.2" stroke="#4d8b66" stroke-width="1.5" stroke-linecap="round"/>
  <rect x="39" y="29.6" width="13" height="7.4" rx="1.6" fill="#ffffff" stroke="#3e7e57" stroke-width="1.2"/>
  <text x="45.5" y="35.3" text-anchor="middle" font-size="5.8" font-weight="700" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" fill="#1e5736">$</text>
  <path d="M35.5 40.8C37.5 38.4 39.2 42 41.2 40.2C43 38.6 44.5 41.6 46.8 39.8C48.4 38.6 49.8 40.6 51.5 40.4" stroke="#215c3a" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="12" y="40.5" width="4.5" height="2" rx="0.6" fill="#2e6b46"/>
  <rect x="18" y="40.5" width="7" height="2" rx="0.6" fill="#2e6b46"/>
  <rect x="26.5" y="40.5" width="5.5" height="2" rx="0.6" fill="#2e6b46"/>
</svg>
`;

// --- Pure JS PNG encoder ---
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- SDF geometry helpers in 0..64 coordinate space ---
function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function sdRoundedBox(px, py, x, y, w, h, r) {
  const cx = x + w * 0.5;
  const cy = y + h * 0.5;
  const bx = w * 0.5 - r;
  const by = h * 0.5 - r;
  const qx = Math.abs(px - cx) - bx;
  const qy = Math.abs(py - cy) - by;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

// Precompute polyline points for signature wave
function buildSignaturePolyline() {
  const anchors = [
    [35.2, 40.8],
    [37.4, 38.9],
    [39.4, 41.3],
    [41.4, 39.8],
    [43.4, 41.2],
    [45.8, 39.5],
    [48.2, 40.8],
    [51.2, 40.1],
  ];
  const pts = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const [x0, y0] = anchors[i];
    const [x1, y1] = anchors[i + 1];
    const midX = (x0 + x1) * 0.5;
    const midY = (y0 + y1) * 0.5;
    const prev = i === 0 ? anchors[0] : [(anchors[i - 1][0] + x0) * 0.5, (anchors[i - 1][1] + y0) * 0.5];
    const steps = 6;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const it = 1 - t;
      pts.push([
        it * it * prev[0] + 2 * it * t * x0 + t * t * midX,
        it * it * prev[1] + 2 * it * t * y0 + t * t * midY,
      ]);
    }
  }
  return pts;
}

// Precompute clean "$" glyph segments inside amount box centered at (45.5, 33.3)
function buildDollarPolyline() {
  const segs = [];
  // Vertical bar
  segs.push([45.5, 30.8, 45.5, 35.8]);
  // S-curve: upper arc + diagonal + lower arc
  const upper = [
    [46.85, 32.0],
    [46.3, 31.45],
    [45.5, 31.35],
    [44.6, 31.5],
    [44.2, 32.0],
    [44.25, 32.65],
    [44.75, 33.05],
    [45.5, 33.3],
    [46.3, 33.55],
    [46.8, 33.95],
    [46.85, 34.6],
    [46.4, 35.1],
    [45.5, 35.25],
    [44.65, 35.1],
    [44.15, 34.55],
  ];
  for (let i = 0; i < upper.length - 1; i++) {
    segs.push([upper[i][0], upper[i][1], upper[i + 1][0], upper[i + 1][1]]);
  }
  return segs;
}

const SIG_PTS = buildSignaturePolyline();
const DOLLAR_SEGS = buildDollarPolyline();

const TILE_C0 = hexToRgb("#d8f0df");
const TILE_C1 = hexToRgb("#9fcfa9");
const TILE_BORDER = hexToRgb("#2e6b46");
const CHECK_C0 = hexToRgb("#f5fbf6");
const CHECK_C1 = hexToRgb("#d9eee0");
const CHECK_BORDER = hexToRgb("#3e7e57");
const SHADOW_RGB = hexToRgb("#1e4c30");
const BAR_DARK = hexToRgb("#2c6744");
const BAR_MID = hexToRgb("#5e9975");
const BAR_LIGHT = hexToRgb("#77ae8b");
const LINE_COL = hexToRgb("#4d8b66");
const BOX_BG = hexToRgb("#ffffff");
const DOLLAR_COL = hexToRgb("#1e5736");
const SIG_COL = hexToRgb("#215c3a");
const MICR_COL = hexToRgb("#2e6b46");

function blend(dst, rgb, alpha) {
  const a = clamp01(alpha);
  const inv = 1 - a;
  const outA = a + dst[3] * inv;
  if (outA <= 0) return;
  dst[0] = (rgb[0] * a + dst[0] * dst[3] * inv) / outA;
  dst[1] = (rgb[1] * a + dst[1] * dst[3] * inv) / outA;
  dst[2] = (rgb[2] * a + dst[2] * dst[3] * inv) / outA;
  dst[3] = outA;
}

function renderIcon(size) {
  const out = Buffer.alloc(size * size * 4);
  const aa = 64 / size; // 1 pixel in 0..64 coords
  const pixel = [0, 0, 0, 0];

  const fillCoverage = (d) => clamp01(0.5 - d / aa);
  const strokeCoverage = (d, halfWidth) => clamp01(0.5 - (Math.abs(d) - halfWidth) / aa);

  for (let y = 0; y < size; y++) {
    const py = ((y + 0.5) / size) * 64;
    for (let x = 0; x < size; x++) {
      const px = ((x + 0.5) / size) * 64;
      pixel[0] = 0;
      pixel[1] = 0;
      pixel[2] = 0;
      pixel[3] = 0;

      // 1. Outer rounded tile
      const dTile = sdRoundedBox(px, py, 2, 2, 60, 60, 14);
      if (dTile < aa * 2) {
        const gt = clamp01(((px - 8) + (py - 4)) / (48 + 56));
        const tileRgb = [
          lerp(TILE_C0[0], TILE_C1[0], gt),
          lerp(TILE_C0[1], TILE_C1[1], gt),
          lerp(TILE_C0[2], TILE_C1[2], gt),
        ];
        blend(pixel, tileRgb, fillCoverage(dTile));
        blend(pixel, TILE_BORDER, strokeCoverage(dTile, 0.75) * fillCoverage(dTile));
      }

      // 2. Subtle check drop shadow
      const dShadow = sdRoundedBox(px, py, 7, 19.0, 50, 30, 4);
      if (dShadow < 2.2) {
        const sCov = clamp01(1 - (dShadow + 0.6) / 2.6);
        blend(pixel, SHADOW_RGB, sCov * 0.16);
      }

      // 3. Check card
      const dCheck = sdRoundedBox(px, py, 7, 17, 50, 30, 4);
      if (dCheck < aa * 2) {
        const gt = clamp01(((px - 8) + (py - 16)) / (48 + 32));
        const checkRgb = [
          lerp(CHECK_C0[0], CHECK_C1[0], gt),
          lerp(CHECK_C0[1], CHECK_C1[1], gt),
          lerp(CHECK_C0[2], CHECK_C1[2], gt),
        ];
        blend(pixel, checkRgb, fillCoverage(dCheck));

        // Subtle safety-paper tint lines inside the check
        if (dCheck < -0.8) {
          const stripe = Math.sin((py - 17) * 2.2) > 0.55 ? 0.04 : 0;
          if (stripe > 0) blend(pixel, CHECK_BORDER, stripe);
        }

        blend(pixel, CHECK_BORDER, strokeCoverage(dCheck, 0.72));
      }

      // 4. Header bars (payer & check#/date)
      blend(pixel, BAR_DARK, fillCoverage(sdRoundedBox(px, py, 12, 22, 16, 2.4, 1.2)));
      blend(pixel, BAR_MID, fillCoverage(sdRoundedBox(px, py, 12, 26.2, 11, 1.8, 0.9)));
      blend(pixel, BAR_DARK, fillCoverage(sdRoundedBox(px, py, 42, 22, 10, 2.4, 1.2)));
      blend(pixel, BAR_LIGHT, fillCoverage(sdRoundedBox(px, py, 39, 26.2, 13, 1.8, 0.9)));

      // 5. Pay-to line
      const dPayLine = sdSegment(px, py, 12, 33.2, 36, 33.2) - 0.75;
      blend(pixel, LINE_COL, fillCoverage(dPayLine));

      // 6. White amount box with "$"
      const dAmt = sdRoundedBox(px, py, 39, 29.6, 13, 7.4, 1.6);
      if (dAmt < aa * 2) {
        blend(pixel, BOX_BG, fillCoverage(dAmt));
        blend(pixel, CHECK_BORDER, strokeCoverage(dAmt, 0.58));
      }
      if (px >= 42 && px <= 49 && py >= 29.5 && py <= 37.2) {
        let minD = 999;
        for (let i = 0; i < DOLLAR_SEGS.length; i++) {
          const s = DOLLAR_SEGS[i];
          const d = sdSegment(px, py, s[0], s[1], s[2], s[3]);
          if (d < minD) minD = d;
        }
        blend(pixel, DOLLAR_COL, fillCoverage(minD - 0.44));
      }

      // 7. Signature wave
      if (px >= 34 && px <= 53 && py >= 37.5 && py <= 43) {
        let minS = 999;
        for (let i = 0; i < SIG_PTS.length - 1; i++) {
          const a = SIG_PTS[i];
          const b = SIG_PTS[i + 1];
          const d = sdSegment(px, py, a[0], a[1], b[0], b[1]);
          if (d < minS) minS = d;
        }
        blend(pixel, SIG_COL, fillCoverage(minS - 0.62));
      }

      // 8. MICR bars bottom-left
      blend(pixel, MICR_COL, fillCoverage(sdRoundedBox(px, py, 12, 40.5, 4.5, 2, 0.6)));
      blend(pixel, MICR_COL, fillCoverage(sdRoundedBox(px, py, 18, 40.5, 7, 2, 0.6)));
      blend(pixel, MICR_COL, fillCoverage(sdRoundedBox(px, py, 26.5, 40.5, 5.5, 2, 0.6)));

      const idx = (y * size + x) * 4;
      out[idx] = Math.round(pixel[0]);
      out[idx + 1] = Math.round(pixel[1]);
      out[idx + 2] = Math.round(pixel[2]);
      out[idx + 3] = Math.round(pixel[3] * 255);
    }
  }

  return encodePng(size, size, out);
}

fs.mkdirSync(path.dirname(PUBLIC_SVG), { recursive: true });
fs.mkdirSync(ICONS_DIR, { recursive: true });

fs.writeFileSync(PUBLIC_SVG, ICON_SVG, "utf-8");
console.log(`Wrote ${PUBLIC_SVG}`);

const targets = [
  { file: "icon.png", size: 512 },
  { file: "128x128@2x.png", size: 256 },
  { file: "128x128.png", size: 128 },
  { file: "32x32.png", size: 32 },
];

for (const { file, size } of targets) {
  const png = renderIcon(size);
  const dest = path.join(ICONS_DIR, file);
  fs.writeFileSync(dest, png);
  console.log(`Wrote ${dest} (${size}x${size}, ${png.length} bytes)`);
}
