# AC Check Writer

Local desktop check writing and simple payroll application built with Tauri 2, React, TypeScript, and SQLite.

## Features

- Company and personal payer profiles with separate bank accounts and layouts
- Write, preview, and print blank or pre-printed checks (with GnuMICR font support)
- Check register with search, duplicate, void, and CSV import
- Payee management and reusable default memos
- Simple payroll processing with YTD tracking, earning/deduction types, and quarterly tax reports
- Local SQLite database with automatic startup backups, manual export/import, and print calibration
- Signed in-app auto-updates via GitHub Releases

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

## Auto-Update

The app checks `https://github.com/javasunny/ac-check-writer/releases/latest/download/latest.json` automatically a few seconds after startup (in production builds), and you can also check manually in **Settings -> About & Updates**.

## Development

```bash
pnpm install
pnpm test
pnpm build
pnpm tauri dev
```

## Releasing a New Version

1. Bump the version across `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`:

```bash
pnpm release:bump 0.1.1
```

2. Commit the changes, create a matching git tag, and push:

```bash
git add -A
git commit -m "chore: release v0.1.1"
git tag v0.1.1
git push origin main --tags
```

GitHub Actions (`.github/workflows/release.yml`) will build both macOS universal and Windows releases, sign the updater artifacts, and publish them along with `latest.json`.

> **Important:** Back up your Tauri updater private key (`~/.tauri/ac-check-writer.key`) and password (`~/.tauri/ac-check-writer.password.txt`) securely. If either is lost, existing installations will not be able to verify future auto-updates.
