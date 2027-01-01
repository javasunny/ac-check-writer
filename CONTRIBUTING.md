# Contributing to AC Check Writer

Thank you for helping improve AC Check Writer! Please review these guidelines before opening a pull request.

## Prerequisites

- **Node.js** 22+
- **pnpm** 10+
- **Rust** stable toolchain (with `clippy`)
- **Tauri 2 system prerequisites** for your OS — see the [Tauri prerequisites guide](https://v2.tauri.app/start/prerequisites/)

## Local Setup

```bash
pnpm install
pnpm test
pnpm build
pnpm tauri dev
```

For an overview of the repository layout and subsystems, read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Development rules, UI conventions, and known pitfalls are documented in [AGENTS.md](AGENTS.md).

## Required Checks Before Opening a PR

Frontend changes:

```bash
pnpm test
pnpm build
```

Note that `pnpm build` runs `tsc` across both application and test files before building with Vite.

If you touched anything under `src-tauri/`:

```bash
cd src-tauri
cargo check --all-targets
cargo clippy --all-targets -- -D warnings
cargo test
```

## Database Migrations

SQLite migrations live in `src-tauri/migrations/*.sql`. Whenever you add a new migration, you **must** register it in both runtimes:

1. `src-tauri/src/lib.rs` (Tauri desktop SQLite)
2. `src/db/client.ts` (browser dev & `pnpm test` via `sql.js`)

## Commit & Pull Request Guidelines

- Use **Conventional Commits** (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
- Keep pull requests **small and focused** on a single logical change so they are easy to review and revert.
- Record user-facing changes under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md).
- **Never commit real sensitive data** — no real `.mdb` backups, company/customer/employee/bank PII, real check PDFs, or Tauri signing keys/passwords. Always use clearly synthetic fixtures in tests and screenshots.
- Avoid growing existing 1,000+ line page files (`SettingsPage.tsx`, `EmployeesPage.tsx`, `RegisterPage.tsx`, etc.); extract new modals, panels, or sections into dedicated components under `src/components/`.

## AI-Assisted Contributions

AI-assisted pull requests are welcome! If you use an AI coding assistant:

1. Follow the repository rules in [AGENTS.md](AGENTS.md).
2. Read, understand, and take responsibility for every line in your diff.
3. Include focused tests and verify the change locally before submitting.
4. Note in the PR template that the change was AI-assisted and summarize how you verified it.

## Security Issues

Please do **not** report security vulnerabilities through public issues. Follow [SECURITY.md](SECURITY.md) instead.
