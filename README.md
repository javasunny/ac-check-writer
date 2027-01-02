# AC Check Writer

[![CI](https://github.com/javasunny/ac-check-writer/actions/workflows/ci.yml/badge.svg)](https://github.com/javasunny/ac-check-writer/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/javasunny/ac-check-writer)](https://github.com/javasunny/ac-check-writer/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey.svg)](https://github.com/javasunny/ac-check-writer/releases)

Local-first desktop check writing and simple payroll application built with **Tauri 2**, **React**, **TypeScript**, and **SQLite**.

## Screenshots

> All company, bank, payee, and employee details shown below are synthetic demo data.

### Write Check & Live MICR Preview

![Write Check screen with live GnuMICR check preview](docs/images/write-check.png)

### Payroll Run Wizard

![Payroll Run Wizard showing calculated gross pay, deductions, and net pay](docs/images/payroll.png)

### Check Register

![Check Register showing issued regular and payroll checks with search and filters](docs/images/check-register.png)

## Features

- **Payer Profiles & Bank Accounts:** Manage multiple company and personal profiles with separate bank accounts, check numbering, signatures, and print layouts.
- **Check Writing & MICR Printing:** Write, preview, and print blank or pre-printed checks with real `GnuMICR` E-13B font support and native macOS printing.
- **Check Register & Categories:** Search, duplicate, void, categorize, and import checks from CSV, plus 1099-related tracking and reporting.
- **Payees & Reusable Defaults:** Maintain payee directories and default memos/categories.
- **Payroll & Timecards:** Process payroll with earning/deduction types, historical pay-rate tracking, YTD stubs, timecard calculation, and AI OCR parsing.
- **Phone LAN QR Scan Upload:** Pair a phone over your local network via QR code to scan paper timecards straight into payroll without third-party cloud storage.
- **Reports, Exports & CPA Email:** Generate quarterly tax and summary reports, export to PDF/CSV/XLSX, and send packages to your CPA via SMTP or macOS `Mail.app`.
- **Local SQLite & Auto-Backups:** All core financial data stays on-device with automatic startup backups, manual export/import, and print calibration sheets.
- **Signed Auto-Updates:** Verifies and installs updates from GitHub Releases using Tauri's embedded signing public key.

## Download & Install

Pre-built installers for macOS (Universal: Apple Silicon & Intel) and Windows are published on the [GitHub Releases](https://github.com/javasunny/ac-check-writer/releases) page.

### macOS (Unsigned Build)

1. Download the `.dmg` file and drag **AC Check Writer** into **Applications**.
2. On first launch, right-click the app in Applications and choose **Open** (then confirm **Open**).
3. If macOS reports the app is damaged or cannot be opened, remove the quarantine attribute in Terminal:

```bash
xattr -cr "/Applications/AC Check Writer.app"
```

### Windows (Unsigned Build)

1. Download the `-setup.exe` installer (or `.msi`) and run it.
2. If Windows SmartScreen appears, click **More info** -> **Run anyway**.

### Build from Source

If you prefer not to run unsigned binaries, you can build locally:

```bash
pnpm install
pnpm test
pnpm build
pnpm tauri build
```

## Auto-Update

Production builds check `https://github.com/javasunny/ac-check-writer/releases/latest/download/latest.json` automatically a few seconds after startup, and you can also check manually in **Settings -> About & Updates**.

## Development

```bash
pnpm install
pnpm test
pnpm build
pnpm tauri dev
```

For backend changes under `src-tauri/`:

```bash
cd src-tauri
cargo check --all-targets
cargo clippy --all-targets -- -D warnings
cargo test
```

## Disclaimer

> AC Check Writer is provided **"as is"** under the MIT License for convenience and local bookkeeping. It does **not** constitute legal, tax, accounting, or banking advice. Always verify check alignment, MICR encoding, and deposit acceptance with your bank, and confirm payroll calculations and tax filings with a qualified CPA or tax professional.

## Documentation & Community

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Changelog](CHANGELOG.md)
- [Security Policy](SECURITY.md)
- [Releasing Guide (Maintainers)](docs/RELEASING.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md) — includes license details for bundled `GnuMICR.ttf`
- [MIT License](LICENSE)
