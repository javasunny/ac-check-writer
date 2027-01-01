# AGENTS.md

Rules, pitfalls, and invariants for agents working in `ac-check-writer`.

## 1. Build, Test & Release Guardrails

- **Required verification**: After frontend changes, run `pnpm test` and `pnpm build` (`tsc` now typechecks both app and test files). After any change under `src-tauri/`, also run `cargo check --all-targets`, `cargo clippy --all-targets -- -D warnings`, and `cargo test` (in `src-tauri/`).
- **Release isolation**: Do not bump versions or create git tags during normal development. Normal pushes to `main` only run CI (`.github/workflows/ci.yml`). Only when releasing, follow `docs/RELEASING.md`: update `CHANGELOG.md`, run `pnpm release:bump <version>`, commit, and push a `v*` tag to trigger `.github/workflows/release.yml`.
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

## 5. Open-Source Hygiene & Contribution Standards

- **Focused Conventional Commits**: Keep commits and PRs scoped to one logical change using Conventional Commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
- **Commit cadence & push safety**: Commit per complete, verified logical unit—after required tests/builds pass and after checking `git status` to ensure no sensitive files or PII are included. Avoid both giant multi-feature commits and noisy `wip`/typo commits on `main` (squash or amend fragmented local commits before pushing). At a clean verified commit checkpoint, proactively prompt the user with an interactive choice (`ask_question`) to pick: (a) local commit only, (b) commit and push to `main`, or (c) skip committing for now—**never** run `git push` without explicit user selection. Whenever the user chooses to commit, also assess and recommend—with a brief rationale—whether the change warrants a new `v*` release tag (e.g., shippable user-facing features, bug fixes, or security hardening vs. internal docs/CI/test/refactor changes); only bump versions or create/push a tag (per `docs/RELEASING.md`) after the user confirms.
- **Keep docs & changelog in sync**: Record user-facing changes under `## [Unreleased]` in `CHANGELOG.md`; update `README.md` for major new features and `docs/ARCHITECTURE.md` / `SECURITY.md` when changing storage, network behavior, or external integrations.
- **Third-party licensing**: Document any newly bundled third-party font, binary, or vendored asset and its license in `THIRD_PARTY_NOTICES.md`.
- **Avoid growing monolithic files**: Do not keep piling new modals, panels, or unrelated sub-features into existing 1,000+ line page files (`SettingsPage.tsx`, `EmployeesPage.tsx`, `RegisterPage.tsx`, etc.); extract new UI sections into dedicated components under `src/components/`.
