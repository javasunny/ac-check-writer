# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.0] - 2027-01-02

### Added
- Migration `0007_phase2_foundation.sql` (strictly additive) adding `payer_profiles.ein`, `checks.render_snapshot_json`, `paycheck_deductions.deduction_code`, customizable `expense_categories`, and `payroll_drafts`.
- Multi-bank account management modal (`BankAccountsModal`) accessible from **Settings → Payer Profiles → Banks** (add, edit, set default, and safely delete unreferenced accounts).
- Customizable expense categories panel (`ExpenseCategoriesPanel`) under **Settings → Categories** supporting create, rename (with option to update existing checks & payees), and archive/restore.
- Employer **EIN** field on company profiles and employer address + EIN on printed payroll stubs, plus overflow grouping (`Other (N more)`) when earnings or deductions exceed 8 rows.
- Automatic payroll wizard draft persistence (`payroll_drafts`) with a **Start Fresh** button, plus clickable **Recent Pay Runs** detail modal (`PayRunDetailModal`) showing paychecks, saved timecards, and batch reprint.
- Check Register bank account & category filters, reconciliation summary strip (**Active Total**, **Cleared**, **Outstanding**), post-issue **Category** / **Memo** editing in the detail drawer, and optional `category` column support in CSV import.
- Unified frontend migration discovery (`src/db/migrations.ts`) and a Rust parity unit test ensuring every `src-tauri/migrations/*.sql` file is registered in sequence.
- Historical database upgrade compatibility test suite (`src/db/compat.test.ts`) verifying upgrades from `0001_initial.sql`, report integrity, and backup schema-version validation.
- One-click **Restore** action for each entry in **Recent Automatic Backups** (with pre-restore safety backup and automatic app relaunch).
- Duplicate check-number confirmation prompt before finalizing a payroll run if any check number already exists in the selected bank account.
- Conditional **Other Deductions** column in CPA Monthly Summary table, CSV, PDF, and Excel (`.xlsx`) exports so totals always balance horizontally.
- Support editing effective dates and reasons and deleting entries directly in the Pay Rate History modal (`EmployeeRateHistoryModal`).
- Migration `0006_backfill_employee_rate_history.sql` to backfill initial rate history rows for employees created before rate history tracking existed.

### Changed
- Upgraded automatic startup backups and manual database export to use SQLite `VACUUM INTO` atomic snapshots (with fallback to file copy on startup) and owner-only Unix file/directory permissions (`0600` / `0700`).
- Hardened database restore to validate SQLite integrity and `_sqlx_migrations` schema version (blocking restores from newer app versions), close the active database connection, clear stale `-wal`/`-shm` sidecars, and atomically swap the file before relaunching.
- Wrapped `finalizePayRun`, `voidCheck`, and `importChecksFromCsvRows` in `withTransaction()` with compensating rollback cleanup on error.
- Scoped duplicate check-number checks to `bank_account_id` instead of `payer_profile_id` across Write Check, Payroll, and CSV Import.
- Replaced hardcoded `(4.95%)` state withholding header on CPA Monthly Summary and Excel export with the company's actual `STATE_TAX` default rate.

### Fixed
- Cloned `paycheck_timecards` when voiding and reprinting a payroll check with a new check number.
- Removed duplicate `1099-NEC Summary` table mistakenly rendered inside the Reports filter bar.
- Filtered `getQuarterlyTaxSummaryReport` to tax deductions (`category = 'tax'`) so pre-tax/post-tax deductions (such as 401k and Health Insurance) are excluded from quarterly tax totals.
- Matched deduction categories in `getEmployeeAnnualSummaryReport` by stable `code` (falling back to label for legacy rows) so renamed tax labels still roll up accurately.
- Grouped timecard overtime calculation (`summarizeTimecard`) into 7-day FLSA workweeks so biweekly periods do not misclassify 35h+35h weeks as overtime.
- Automatically backfill a missing baseline `Initial rate` entry in `updateEmployee()` before recording a pay change for legacy employees with no prior history.
- Moved `Effective Date` and `Change Reason` fields directly below the pay inputs in the Add/Edit Employee modal, surfaced them when creating an employee, and auto-scrolled the warning banner into view on pay changes.
- Portaled `DatePickerInput` calendar popovers to `document.body` with `position: fixed` so they are never clipped inside scrollable modals or tables.

### Security
- Moved desktop timecard AI OCR HTTP requests into a Rust backend command (`src-tauri/src/ocr.rs`) using owner-only temporary config/payload files (`0600`) and header-based auth (no `?key=` in URLs), and tightened WebView CSP `connect-src` to `'self' ipc: http://ipc.localhost`.
- Added strict SMTP host/email validation (blocking leading `-` flag injection) in `src-tauri/src/email.rs`, owner-only permissions on Mail.app attachments and non-macOS temporary print PDFs, and automatic startup cleanup of temporary files older than 1 hour.
- Hardened the temporary LAN phone-scan upload server (`src-tauri/src/lan_upload.rs`) with a max concurrency limit (4), invalid-request session cutoff (20), MIME allowlist (`image/jpeg` / `image/png`), and binary magic-byte verification.
- Neutralized spreadsheet formula injection prefixes (`=`, `+`, `@`, tab, CR, non-numeric `-`) in CSV exports while preserving legitimate negative numbers and currency strings.
- Changed the AI OCR API Key in **Settings → AI OCR & CPA Email** to display a non-revealable masked preview (prefix + `****` + suffix, click to replace) without keeping the raw key in form state, preserving the saved key when left blank with an explicit **Clear Saved Key** button.
- Removed the eye reveal toggle from the SMTP Password field in **Settings → AI OCR & CPA Email**, making it write-only and non-revealable with an explicit **Clear Saved Password** button while preserving the saved password when left blank.

## [0.1.3] - 2027-01-02

### Added
- Open-source governance files: MIT `LICENSE`, `THIRD_PARTY_NOTICES.md`, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `docs/ARCHITECTURE.md`, and `docs/RELEASING.md`.
- GitHub issue templates, pull request template, and Dependabot configuration.
- `.editorconfig`, test-file TypeScript typechecking, and Rust CI checks (`cargo check`, `cargo clippy`, `cargo test`).
- Rust unit tests for `src-tauri/src/email.rs` and `src-tauri/src/lan_upload.rs`.

### Changed
- Updated `README.md` with badges, up-to-date feature list, build-from-source guidance, and disclaimer.
- Updated `AGENTS.md` with Rust verification, changelog/docs hygiene, third-party licensing, and component-size guardrails.

### Security
- Tightened the Tauri webview Content Security Policy in `src-tauri/tauri.conf.json` (replacing `csp: null`) and documented it in `SECURITY.md`.

## [0.1.2] - 2027-01-01

### Added
- Timecard tracking persisted via database migration `0005_timecards.sql`.
- Timecard hours/overtime calculation and OCR parsing utilities.
- Local-network QR-code phone scan upload flow (`src-tauri/src/lan_upload.rs`) for importing paper timecards into payroll.
- Excel (`.xlsx`) workbook export for reports.
- Native CPA email delivery via SMTP or macOS `Mail.app` (`src-tauri/src/email.rs`) with configurable email settings.
- Signature file handling improvements and corresponding unit/integration tests.

## [0.1.1] - 2026-12-31

### Added
- Check categories and 1099-related tracking via database migration `0004_categories_and_1099.sql`.
- `AGENTS.md` documenting project invariants, build/test guardrails, and UI conventions.

### Changed
- Improved payee management, check register workflows, reporting, and `StateSelect` dropdown behavior.
- Consolidated navigation by removing the standalone dashboard page.

## [0.1.0] - 2026-12-30

### Added
- Initial release of AC Check Writer (Tauri 2, React 19, TypeScript, SQLite).
- Company and personal payer profiles with separate bank accounts and print layouts.
- Blank and pre-printed check writing, PDF preview, and printing with `GnuMICR` font support.
- Check register with search, duplicate, void, and CSV import.
- Payee management and reusable default memos.
- Simple payroll processing with YTD tracking, earning/deduction types, rate history, and quarterly tax reports.
- Local SQLite database with automatic startup backups, manual export/import, and print calibration sheets.
- Signed in-app auto-updates via GitHub Releases.

[Unreleased]: https://github.com/javasunny/ac-check-writer/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/javasunny/ac-check-writer/compare/v0.1.3...v0.2.0
[0.1.3]: https://github.com/javasunny/ac-check-writer/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/javasunny/ac-check-writer/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/javasunny/ac-check-writer/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/javasunny/ac-check-writer/releases/tag/v0.1.0
