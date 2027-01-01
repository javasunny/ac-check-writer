# Third-Party Notices

This project's own source code is licensed under the [MIT License](LICENSE). It bundles or depends on the following third-party assets and libraries, which remain subject to their respective licenses.

## Bundled Assets

### GnuMICR Font (`public/fonts/GnuMICR.ttf`)

- **Copyright:** Copyright (c) 2000-2003, Eric Sandeen (`sandeen-gnumicr@sandeen.net`)
- **License:** GNU General Public License (GPL) — see the embedded font metadata and [www.gnu.org](https://www.gnu.org/licenses/)
- **Note:** `GnuMICR.ttf` is a separate third-party font asset bundled for rendering standards-compliant MICR E-13B characters on printed checks and PDF previews. Its GPL terms apply to the font file itself and are distinct from the MIT License covering AC Check Writer's source code.

## Major Runtime Dependencies

| Package | License | Purpose |
| --- | --- | --- |
| [Tauri](https://github.com/tauri-apps/tauri) (`@tauri-apps/*`, `tauri*`) | Apache-2.0 OR MIT | Cross-platform desktop shell and native plugins |
| [React / React DOM](https://github.com/facebook/react) | MIT | Desktop UI framework |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | MIT | PDF generation for checks, stubs, and reports |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit) | MIT | Custom TrueType font embedding (including GnuMICR) |
| [sql.js](https://github.com/sql-js/sql.js) | MIT | Browser/test SQLite WebAssembly runtime |
| [react-day-picker](https://github.com/gpbl/react-day-picker) | MIT | Date picker component |

For the complete transitive dependency graph, see `pnpm-lock.yaml` and `src-tauri/Cargo.lock`.
