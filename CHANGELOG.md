# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Support editing effective dates and reasons and deleting entries directly in the Pay Rate History modal (`EmployeeRateHistoryModal`).
- Migration `0006_backfill_employee_rate_history.sql` to backfill initial rate history rows for employees created before rate history tracking existed.

### Fixed
- Automatically backfill a missing baseline `Initial rate` entry in `updateEmployee()` before recording a pay change for legacy employees with no prior history.
- Moved `Effective Date` and `Change Reason` fields directly below the pay inputs in the Add/Edit Employee modal, surfaced them when creating an employee, and auto-scrolled the warning banner into view on pay changes.
- Portaled `DatePickerInput` calendar popovers to `document.body` with `position: fixed` so they are never clipped inside scrollable modals or tables.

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

[Unreleased]: https://github.com/javasunny/ac-check-writer/compare/v0.1.3...HEAD
[0.1.3]: https://github.com/javasunny/ac-check-writer/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/javasunny/ac-check-writer/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/javasunny/ac-check-writer/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/javasunny/ac-check-writer/releases/tag/v0.1.0
