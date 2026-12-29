import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(root, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const productionFiles = [
  "manifest.json",
  "assets/lock.svg",
  "assets/montserrat-latin.woff2",
  "assets/Montserrat-OFL.txt",
  "background.js",
  "authorization.js",
  "content/challenge.js",
  "content/controller.js",
  "content/countdown.js",
  "content/detection.js",
  "content/gate.js",
  "content/glow.js",
  "content/navigation.js",
  "content/observation-session.js",
  "content/styles.css",
  "options/index.html",
  "options/options.js",
  "options/styles.css",
  "shared/challenge.js",
  "shared/graphql.js",
  "shared/observation.js",
  "shared/routes.js",
  "shared/settings.js",
  "shared/state.js",
  "shared/unread.js",
].sort();

function fail(message) {
  console.error(`Package check failed: ${message}`);
  process.exitCode = 1;
}

function localPath(reference, base = "") {
  if (typeof reference !== "string" || /^(?:[a-z]+:|\/|#)/i.test(reference)) return null;
  return path.posix.normalize(path.posix.join(base, reference.split(/[?#]/, 1)[0]));
}

const included = new Set(productionFiles);
for (const file of productionFiles) {
  const absolute = path.join(root, file);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) fail(`missing production file ${file}`);
}

if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(manifest.version ?? "")) fail("manifest version is missing or invalid");
if (manifest.manifest_version !== 2) fail("expected a Firefox Manifest V2 add-on");

const toolbarIcon = manifest.browser_action?.default_icon;
const manifestReferences = [
  ...(manifest.background?.scripts ?? []),
  ...(manifest.content_scripts ?? []).flatMap(script => [...(script.js ?? []), ...(script.css ?? [])]),
  manifest.options_ui?.page,
  manifest.icons && Object.values(manifest.icons),
  typeof toolbarIcon === "string" ? toolbarIcon : Object.values(toolbarIcon ?? {}),
  ...(manifest.web_accessible_resources ?? []),
].flat(2).filter(Boolean);
for (const reference of manifestReferences) {
  const normalized = localPath(reference);
  if (!normalized || !included.has(normalized)) fail(`manifest references non-package or missing path ${reference}`);
}

for (const file of productionFiles.filter(file => file.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(root, file), "utf8");
  const base = path.posix.dirname(file);
  for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/gi)) {
    const reference = localPath(match[1], base);
    if (reference && !included.has(reference)) fail(`${file} references non-package or missing path ${match[1]}`);
  }
}

if (process.exitCode) process.exit(process.exitCode);
console.log(`Verified AntiScroll ${manifest.version}: ${productionFiles.length} production files, all local manifest and options-page paths included.`);

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const outputArg = args.indexOf("--out");
if (args.some(argument => argument !== "--check" && argument !== "--out" &&
    (outputArg < 0 || argument !== args[outputArg + 1]))) {
  console.error("Usage: node scripts/package.mjs [--check | --out <archive.zip>]");
  process.exit(2);
}
if (outputArg >= 0 && (!args[outputArg + 1] || args[outputArg + 1] === "--check" ||
    args.indexOf("--out", outputArg + 1) >= 0 || checkOnly)) {
  console.error("--out needs one destination and cannot be combined with --check.");
  process.exit(2);
}
if (checkOnly) process.exit(0);
if (process.platform !== "win32") {
  console.error("Archive creation currently uses Windows PowerShell Compress-Archive; run --check on other platforms.");
  process.exit(2);
}

const output = outputArg >= 0 ? path.resolve(args[outputArg + 1]) : path.join(root, "dist", `AntiScroll-v${manifest.version}-beta.zip`);
const stage = fs.mkdtempSync(path.join(os.tmpdir(), "antiscroll-package-"));
try {
  for (const file of productionFiles) {
    const target = path.join(stage, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, file), target);
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const quote = value => `'${value.replaceAll("'", "''")}'`;
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `Compress-Archive -Path (Join-Path ${quote(stage)} '*') -DestinationPath ${quote(output)} -Force`], { stdio: "inherit" });
  console.log(`Created unsigned local beta archive: ${output}`);
} catch (error) {
  console.error(`Could not create the beta archive: ${error.message}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
