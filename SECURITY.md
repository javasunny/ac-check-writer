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
  - **CPA Email Delivery:** Only connects out when you explicitly send or test an email using your configured SMTP server (with strict host/address validation) or macOS `Mail.app` (with owner-only temporary attachment permissions).
  - **Timecard AI OCR:** On desktop, requests are executed natively by the Rust backend (`src-tauri/src/ocr.rs`) using owner-only temporary config/body files (`0600`), header-based authentication (`x-goog-api-key` / `Authorization: Bearer`), and HTTPS/localhost URL validation—only when you explicitly configure and invoke OCR.
- **Optional Temporary LAN Upload Server:** The phone QR-scan timecard feature starts a short-lived local-network HTTP server (`src-tauri/src/lan_upload.rs`) only while the scan modal is open, enforcing concurrent connection limits (4), invalid-request termination (20), and JPEG/PNG MIME + magic-byte checks. Use it only on trusted local networks.
- **Temporary File Hygiene:** Temporary print PDFs (non-macOS), Mail.app attachments, and transient OCR/SMTP config files use owner-only permissions on Unix and stale files older than 1 hour are automatically purged on app startup.
- **Desktop Webview Content Security Policy (CSP):** The Tauri window enforces a restrictive CSP in `src-tauri/tauri.conf.json` (`script-src 'self'`, `base-uri 'self'`, `form-action 'self'`, `connect-src 'self' ipc: http://ipc.localhost`) to block remote scripts and direct external network requests from the WebView while allowing local `blob:` PDF previews, `data:` assets, and Tauri IPC.

## Unsigned Installers & Source Verification

Current release builds are not code-signed with an Apple Developer ID or Windows EV certificate. If you prefer not to bypass OS Gatekeeper or SmartScreen warnings, you can inspect the source code and build the application locally:

```bash
pnpm install
pnpm test
pnpm build
pnpm tauri build
```

For development instructions, see [CONTRIBUTING.md](CONTRIBUTING.md).
