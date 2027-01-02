# Architecture Overview

AC Check Writer is a local-first desktop application built with **Tauri 2**, **React 19**, **TypeScript**, and **SQLite**.

## High-Level Layout

```text
ac-check-writer/
├── public/
│   ├── fonts/GnuMICR.ttf       # MICR E-13B TrueType font for check rendering
│   └── sql-wasm.wasm           # WebAssembly SQLite binary for tests & browser dev
├── src/
│   ├── App.tsx                 # Shell layout, navigation, and global providers
│   ├── components/             # Shared UI controls, modals, and reusable panels
│   ├── db/                     # Data access layer + browser SQLite adapter
│   ├── pages/                  # Route-level feature views
│   ├── payroll/                # Paycheck & timecard calculation engines
│   ├── pdf/                    # PDF layout, MICR formatting, and rendering
│   ├── updater/                # Signed auto-update client
│   └── utils/                  # Validation, formatting, OCR, QR, CSV/XLSX, email
├── src-tauri/
│   ├── migrations/             # SQLite schema migrations (source of truth)
│   └── src/
│       ├── lib.rs              # Tauri app setup, backups, migrations, commands
│       ├── macos_print.m       # Native macOS PDF printing bridge
│       ├── lan_upload.rs       # Temporary LAN HTTP server for phone timecard scan
│       ├── email.rs            # SMTP (via curl) & macOS Mail.app email delivery
│       └── ocr.rs              # Native Rust OCR proxy (Gemini / OpenAI-compatible)
└── scripts/                    # Version bump & SVG icon generation scripts
```

## Key Subsystems

### 1. Dual-Runtime SQLite Layer

The app supports two SQLite backends so business logic and database integration tests run identically in Node/Vitest, browser dev mode, and the packaged desktop app:

- **Desktop (Tauri):** `tauri-plugin-sql` executes migrations registered in `src-tauri/src/lib.rs` against an on-device SQLite file. Automatic `VACUUM INTO` startup backups, schema-version-checked restores, and stale temp-file cleanup live in the same module.
- **Browser / Tests (`pnpm test`, `pnpm dev`):** `src/db/browserSqlite.ts` wraps `sql.js` (`public/sql-wasm.wasm`), and `src/db/migrations.ts` auto-discovers the exact same SQL files from `src-tauri/migrations/*.sql`.
- **Historical Check Snapshots:** Newly issued checks freeze payer (including `ein`), bank, and payee mailing address inside `checks.render_snapshot_json`, and payroll deductions persist `deduction_code`. Legacy rows (`NULL` / empty) seamlessly fall back to live master tables.

> **Invariant:** Never edit already-released files in `src-tauri/migrations/*.sql` (append strictly additive migrations only). Rust's parity test enforces that every `.sql` file in `src-tauri/migrations/` is registered sequentially in `build_migrations()`.

### 2. PDF, MICR & Printing

- Check, payroll stub, calibration sheet, and report PDFs are generated client-side with `pdf-lib` and `@pdf-lib/fontkit` under `src/pdf/`.
- `src/pdf/micr.ts` formats E-13B routing/account/check-number lines rendered using `public/fonts/GnuMICR.ttf`.
- On macOS, `blob:` PDF printing from `iframe.contentWindow.print()` is silently blocked by WKWebView. Printing is routed through a Tauri command backed by `src-tauri/src/macos_print.m`, which presents the native macOS print dialog directly from PDF bytes.

### 3. Timecard OCR & Temporary LAN Upload

- `src/payroll/timecard.ts` parses and totals shift hours, breaks, and overtime.
- `src/utils/timecardOcr.ts` extracts structured entries from scanned timecard images.
- `src-tauri/src/lan_upload.rs` exposes a short-lived local-network HTTP server paired via a generated QR code (`src/utils/qrCode.ts`) so users can photograph a paper timecard on their phone and upload it straight into the active payroll screen.

### 4. Exports & CPA Email Delivery

- Reports export to PDF (`src/pdf/reportRenderer.ts`), CSV (`src/utils/csvExport.ts`), and Excel workbooks (`src/utils/xlsxExport.ts`).
- `src-tauri/src/email.rs` sends report bundles via user-configured SMTP or drafts them directly inside macOS `Mail.app`.

### 5. Signed Auto-Updates

- `src/updater/updater.ts` uses `@tauri-apps/plugin-updater` to check GitHub Releases (`latest.json`) and verify downloaded artifacts against the public key in `src-tauri/tauri.conf.json`.
- Release builds are produced and signed by `.github/workflows/release.yml` when a `v*` tag is pushed (see [RELEASING.md](RELEASING.md)).
