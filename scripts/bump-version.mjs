import fs from "node:fs";
import path from "node:path";

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("Usage: node scripts/bump-version.mjs <x.y.z>");
  process.exit(1);
}

const root = process.cwd();

// 1. package.json
const pkgPath = path.join(root, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
pkg.version = version;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf-8");

// 2. src-tauri/tauri.conf.json
const tauriConfPath = path.join(root, "src-tauri", "tauri.conf.json");
const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, "utf-8"));
tauriConf.version = version;
fs.writeFileSync(tauriConfPath, JSON.stringify(tauriConf, null, 2) + "\n", "utf-8");

// 3. src-tauri/Cargo.toml ([package] section version only)
const cargoPath = path.join(root, "src-tauri", "Cargo.toml");
const cargoText = fs.readFileSync(cargoPath, "utf-8");
const lines = cargoText.split(/\r?\n/);
let inPackage = false;
let updated = false;
const out = lines.map((line) => {
  if (/^\s*\[.*\]\s*$/.test(line)) {
    inPackage = line.trim() === "[package]";
    return line;
  }
  if (inPackage && !updated && /^version\s*=\s*"[^"]*"/.test(line)) {
    updated = true;
    return `version = "${version}"`;
  }
  return line;
});
if (!updated) {
  console.error("Failed to find version in [package] section of src-tauri/Cargo.toml");
  process.exit(1);
}
fs.writeFileSync(cargoPath, out.join("\n"), "utf-8");

console.log(`Bumped version to ${version} in package.json, src-tauri/tauri.conf.json, and src-tauri/Cargo.toml.`);
