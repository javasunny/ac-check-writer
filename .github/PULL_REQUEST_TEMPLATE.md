## Summary

<!-- Briefly describe what this PR changes and why. Keep PRs focused on one logical change. -->

## Type of Change

- [ ] `feat`: New feature
- [ ] `fix`: Bug fix
- [ ] `docs`: Documentation only
- [ ] `refactor`: Code refactoring (no behavior change)
- [ ] `test`: Adding or updating tests
- [ ] `chore`: Build, CI, tooling, or dependency update

## Checklist

- [ ] `pnpm test` passes locally
- [ ] `pnpm build` passes locally (includes `tsc` on app and test files)
- [ ] If `src-tauri/` changed: `cargo check --all-targets`, `cargo clippy --all-targets -- -D warnings`, and `cargo test` pass
- [ ] If a SQLite migration was added: registered in **both** `src-tauri/src/lib.rs` and `src/db/client.ts`
- [ ] No real PII, bank account data, `.mdb` backups, or signing keys are included
- [ ] User-facing changes are noted under `## [Unreleased]` in `CHANGELOG.md`
- [ ] Any new third-party bundled asset is documented in `THIRD_PARTY_NOTICES.md`
- [ ] AI-assisted contribution disclosure (if applicable): I reviewed and verified every line changed (please note tool/verification below)

## Verification

<!-- Describe how you tested this change (screenshots with synthetic data are welcome for UI changes). -->
