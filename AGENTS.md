# AGENTS.md

Rules, pitfalls, and invariants for agents working in `ac-check-writer`.

## 1. Build, Test & Release Guardrails

- **Required verification**: After frontend changes, run `pnpm test` and `pnpm build`. After any change under `src-tauri/`, also run `cargo check` (in `src-tauri/`).
- **Release isolation**: Do not bump versions or create git tags during normal development. Normal pushes to `main` only run CI (`.github/workflows/ci.yml`). Only when releasing, run `pnpm release:bump <version>`, commit, and push a `v*` tag to trigger `.github/workflows/release.yml`.
- **Public repository**: This repository is public. Never commit real `.mdb` backups, real company/customer/employee/bank PII, or Tauri signing keys/passwords (`~/.tauri/*.key`, `~/.tauri/*.password.txt`).

## 2. Cross-Platform & Runtime Pitfalls

- **Register SQLite migrations in both runtimes**: Whenever adding a file in `src-tauri/migrations/*.sql`, register it in **both** `src-tauri/src/lib.rs` and the browser SQLite adapter `src/db/client.ts`. Otherwise desktop builds diverge from `pnpm test` and browser dev mode.
- **Do not print PDFs with `iframe.contentWindow.print()`**: macOS WKWebView silently blocks scripted printing of `blob:` PDFs. Do not fall back to opening an external Preview window either. Route printing through the Tauri native print command (`src-tauri/src/macos_print.m`).

## 3. UI & Interaction Rules

- **Portal all floating menus inside modals/scroll containers**: Dropdowns and popovers rendered inside modals or scrollable regions must use `createPortal(..., document.body)` with `position: fixed`. Never use `position: absolute` inside them, as it expands scrollbars and gets clipped.
- **Prevent overflow at minimum window width (`960px`)**: Keep `min-width: 0` on flex/grid containers and their child controls, and avoid introducing window-level horizontal scrollbars. Keep safe right/bottom padding and scrollbar gutter space inside `.modal-body-scroll` so bottom buttons and right-edge fields are never clipped.
- **Forbid native dialogs and raw controls; reuse shared components**:
  - Use `src/components/FeedbackProvider.tsx` (custom confirm modal + top-right toast). **Never** use `window.confirm` or `window.alert`.
  - Use `src/components/StateSelect.tsx` for US states, `src/components/DatePickerInput.tsx` for dates (never native `<input type="date">`), and `src/components/RowActionMenu.tsx` when table rows have multiple actions.
  - Keep create/edit forms in modals rather than permanently inline on pages. Wire modals with `src/utils/useEscapeKey.ts` and `src/utils/useModalAutoFocus.ts`, lay out multi-field forms with `.form-grid-12`, and keep `input`, `select`, and combobox heights consistent.
- **Format and validate structured US inputs**: Any new phone, SSN, EIN/Tax ID, currency amount, or state field must include real-time formatting and validation (see `src/utils/formatters.ts`)—do not leave bare text inputs.
- **Inline eye toggles for sensitive fields**: Any masked/revealable field (e.g., Account Number, SSN) must use an inline eye icon button on the right edge of the input via `.input-with-icon` / `.input-icon-btn`. Do not place separate `Show`/`Hide` buttons outside the input, and do not add redundant masked-value hints above it (such as `Stored ...: ••••1234`).
- **Code-generated visual assets**: Create icons and logos with code/SVG (e.g., `src/components/Icons.tsx`, `scripts/generate-icons.mjs`). Do not use image-generation tools.

## 4. Data & Check Invariants

- **Preserve historical payroll data**: Record employee pay-rate changes by appending to `employee_rate_history` rather than overwriting historical rates. Reprinting a historical payroll check (single or batch) must restore that check's earnings, deductions, and as-of YTD stub—never fall back to a generic stub.
- **Check integrity and type separation**: Non-payroll checks must never display payroll-only labels (such as `Employee Copy`). Keep PDF rendering and on-screen preview consistent whenever changing amount formatting, phone formatting, check numbering, or real `GnuMICR` font rendering.
