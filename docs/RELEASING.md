# Releasing a New Version

This guide is for project maintainers publishing official releases of **AC Check Writer**.

## Prerequisites

- Push access to `https://github.com/javasunny/ac-check-writer`
- Local Tauri updater signing key and password backed up securely (do **not** commit them to the repository)
- Matching GitHub Actions secrets configured in repository settings:
  - `TAURI_SIGNING_PRIVATE_KEY`
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`

> **Important:** Back up your Tauri updater private key (`~/.tauri/ac-check-writer.key`) and password (`~/.tauri/ac-check-writer.password.txt`) securely. If either is lost, existing installations will not be able to verify future auto-updates.

## Release Checklist

1. Ensure `main` is green in CI (`.github/workflows/ci.yml`) and all intended PRs are merged.
2. Update `CHANGELOG.md`:
   - Move items from `## [Unreleased]` into a new `## [<version>] - YYYY-MM-DD` section.
   - Update the comparison reference links at the bottom of `CHANGELOG.md`.
3. Bump the version across `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`:

```bash
pnpm release:bump 0.1.3
```

4. Run final local verification:

```bash
pnpm test
pnpm build
cd src-tauri && cargo check --all-targets && cargo clippy --all-targets -- -D warnings && cargo test
```

5. Commit the version bump and changelog update, create a matching `v*` tag, and push:

```bash
git add -A
git commit -m "chore: release v0.1.3"
git tag v0.1.3
git push origin main --tags
```

6. Verify `.github/workflows/release.yml` succeeds for both `macos-latest` (universal) and `windows-latest`, and confirm the new GitHub Release contains:
   - macOS `.dmg` and updater tarball/signature
   - Windows `-setup.exe` / `.msi` and updater signature
   - `latest.json`
7. Optionally edit the GitHub Release body to paste the corresponding `CHANGELOG.md` notes for that version.
