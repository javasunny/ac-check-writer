# Security Policy

AC Check Writer handles sensitive local financial data (bank routing and account numbers, payee details, employee records, SSNs, payroll history, and optional email/OCR credentials). Please handle vulnerability reports responsibly.

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |
| `< 0.1.0` | No |

## Reporting a Vulnerability

**Do not open a public GitHub issue for security vulnerabilities.**

Please report security issues privately using GitHub Security Advisories:

- https://github.com/javasunny/ac-check-writer/security/advisories/new

Include as much detail as possible:
- Affected version and operating system (macOS / Windows)
- Steps to reproduce or a minimal proof of concept
- Potential impact (e.g., data exposure, arbitrary file access, network exposure)

## Local-First Privacy & Network Boundaries

AC Check Writer is designed as a **local-first desktop application**:

- **Local Storage:** Check, payee, employee, payroll, and backup data are stored locally in an on-device SQLite database managed by Tauri (`src-tauri/src/lib.rs`).
- **Auto-Updates (Outbound HTTPS):** In production builds, the app checks `https://github.com/javasunny/ac-check-writer/releases/latest/download/latest.json` on startup and when triggered manually in **Settings → About & Updates**. Updates are verified against the embedded Tauri updater public key before installation.
- **Optional External Integrations (User-Configured):**
  - **CPA Email Delivery:** Only connects out when you explicitly send or test an email using your configured SMTP server or macOS `Mail.app`.
  - **Timecard AI OCR:** Only sends uploaded timecard images to an external API when you explicitly configure and invoke OCR.
- **Optional Temporary LAN Upload Server:** The phone QR-scan timecard feature starts a short-lived local-network HTTP server (`src-tauri/src/lan_upload.rs`) only while the scan modal is open. Use it only on trusted local networks.
- **Desktop Webview Content Security Policy (CSP):** The Tauri window enforces a restrictive CSP in `src-tauri/tauri.conf.json` (`script-src 'self'`, `base-uri 'self'`, `form-action 'self'`, and restricted `frame-src`/`object-src`/`connect-src` directives) to block remote or inline script execution while allowing local `blob:` PDF previews, `data:` assets, Tauri IPC, and user-configured HTTPS/localhost OCR endpoints.

## Unsigned Installers & Source Verification

Current release builds are not code-signed with an Apple Developer ID or Windows EV certificate. If you prefer not to bypass OS Gatekeeper or SmartScreen warnings, you can inspect the source code and build the application locally:

```bash
pnpm install
pnpm test
pnpm build
pnpm tauri build
```

For development instructions, see [CONTRIBUTING.md](CONTRIBUTING.md).
