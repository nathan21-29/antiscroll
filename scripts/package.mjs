import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(root, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const productionFiles = [
  "manifest.json",
  "LICENSE.txt",
  "assets/lock.svg",
  "assets/montserrat-latin.woff2",
  "assets/Montserrat-OFL.txt",
  "background.js",
  "preferences-background.js",
  "authorization.js",
  "youtube-authorization.js",
  "usage-background.js",
  "content/challenge.js",
  "content/controller.js",
  "content/countdown.js",
  "content/detection.js",
  "content/gate.js",
  "content/glow.js",
  "content/pause-appearance.js",
  "content/navigation.js",
  "content/send-activity.js",
  "content/observation-session.js",
  "content/styles.css",
  "content/usage.js",
  "content/youtube.css",
  "content/youtube-gate.js",
  "content/youtube-controller.js",
  "dashboard/index.html",
  "dashboard/dashboard.js",
  "dashboard/styles.css",
  "options/index.html",
  "options/options.js",
  "options/styles.css",
  "options/theme.js",
  "shared/challenge.js",
  "shared/graphql.js",
  "shared/observation.js",
  "shared/profile.js",
  "shared/routes.js",
  "shared/settings.js",
  "shared/state.js",
  "shared/unread.js",
  "shared/themes.js",
  "shared/friction.js",
  "shared/cooldown.js",
  "shared/youtube-routes.js",
  "shared/youtube-budget.js",
  "shared/usage.js",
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
if (included.size !== productionFiles.length) fail("duplicate production file");
for (const file of productionFiles) {
  const absolute = path.join(root, file);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) fail(`missing production file ${file}`);
}

if (!/^\d+\.\d+\.\d+$/.test(manifest.version ?? "")) fail("manifest version is missing or invalid");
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
const checkOnly = args.length === 1 && args[0] === "--check";
const customOutput = args.length === 2 && args[0] === "--out" && !args[1].startsWith("--");
if (args.length && !checkOnly && !customOutput) {
  console.error("Usage: node scripts/package.mjs [--check | --out <archive.zip>]");
  process.exit(2);
}
if (checkOnly) process.exit(0);
const output = customOutput ? path.resolve(args[1]) : path.join(root, "dist", `AntiScroll-v${manifest.version}-beta.zip`);
if (path.extname(output).toLowerCase() !== ".zip") {
  console.error("The archive destination must have a .zip extension.");
  process.exit(2);
}
if (process.platform !== "win32") {
  console.error("Archive creation currently uses the Windows .NET ZIP library; run --check on other platforms.");
  process.exit(2);
}
const stage = fs.mkdtempSync(path.join(os.tmpdir(), "antiscroll-package-"));
const archive = `${stage}.zip`;
try {
  const hashes = new Map();
  const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
  for (const file of productionFiles) {
    const target = path.join(stage, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const bytes = fs.readFileSync(path.join(root, file));
    hashes.set(file, sha256(bytes));
    fs.writeFileSync(target, bytes);
  }
  const quote = value => `'${value.replaceAll("'", "''")}'`;
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory(${quote(stage)}, ${quote(archive)})`], { stdio: "inherit" });
  // Read the actual ZIP entries using the platform ZIP library and compare them
  // with the source bytes captured before packaging.
  const inspect = `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem;
    $zip = [System.IO.Compression.ZipFile]::OpenRead(${quote(archive)});
    try {
      $rows = @(foreach ($entry in $zip.Entries) {
        if ($entry.FullName.EndsWith('/')) { continue }
        $stream = $entry.Open(); $hash = [System.Security.Cryptography.SHA256]::Create();
        try { @{ name = $entry.FullName.Replace('\\', '/'); hash = ([BitConverter]::ToString($hash.ComputeHash($stream))).Replace('-', '').ToLowerInvariant() } }
        finally { $stream.Dispose(); $hash.Dispose() }
      });
      ConvertTo-Json -InputObject $rows -Compress
    } finally { $zip.Dispose() }`;
  const entries = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", inspect], { encoding: "utf8" }).replace(/^\uFEFF/, ""));
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.name) || hashes.get(entry.name) !== entry.hash) throw new Error(`unexpected or changed ZIP entry ${entry.name}`);
    seen.add(entry.name);
  }
  if (seen.size !== hashes.size) throw new Error("ZIP is missing production files");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.copyFileSync(archive, output);
  console.log(`Created and verified unsigned local beta archive: ${output}`);
} catch (error) {
  console.error(`Could not create the beta archive: ${error.message}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(archive, { force: true });
  fs.rmSync(stage, { recursive: true, force: true });
}
