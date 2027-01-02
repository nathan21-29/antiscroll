import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { patchBackground } from "./background-patches.mjs";
import { patchContent } from "./content-patches.mjs";

const chromeRoot = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(chromeRoot, "..");
const destination = path.join(chromeRoot, "extension");
const firefox = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const hosts = firefox.permissions.filter(permission => permission.startsWith("https://"));
const backgroundScripts = firefox.background.scripts.filter(file =>
  !["shared/unread.js", "shared/graphql.js"].includes(file));
const icons = Object.fromEntries([16, 32, 48, 128].map(size => [size, `assets/lock-${size}.png`]));

const manifest = {
  manifest_version: 3,
  name: firefox.name,
  version: firefox.version,
  description: "Intentional access to Instagram and YouTube for Chrome.",
  minimum_chrome_version: "120",
  incognito: "not_allowed",
  icons,
  action: { default_title: firefox.browser_action.default_title, default_icon: icons },
  permissions: ["storage", "alarms", "webNavigation"],
  host_permissions: hosts,
  background: { service_worker: "service-worker.js" },
  content_scripts: firefox.content_scripts.map(({ css_origin, ...script }) => ({
    ...script,
    js: ["compat.js", ...script.js.filter(file => file !== "shared/observation.js")],
  })),
  options_ui: firefox.options_ui,
  web_accessible_resources: [{ resources: firefox.web_accessible_resources, matches: hosts }],
};

const files = new Map();
const add = (file, contents) => files.set(file, Buffer.isBuffer(contents) ? contents : Buffer.from(contents));
add("manifest.json", JSON.stringify(manifest, null, 2) + "\n");
add("service-worker.js", `// Generated from the shared background script order.\nimportScripts(\n${["compat.js", ...backgroundScripts].map(file => `  ${JSON.stringify(file)}`).join(",\n")}\n);\n`);
add("compat.js", fs.readFileSync(path.join(chromeRoot, "compat.js")));
for (const icon of Object.values(icons)) add(icon, fs.readFileSync(path.join(chromeRoot, icon)));

function localReference(reference, base) {
  if (/^(?:[a-z]+:|\/|#)/i.test(reference)) return null;
  const file = path.posix.normalize(path.posix.join(base, reference.split(/[?#]/, 1)[0]));
  if (file.startsWith("../") || file === "..") throw new Error(`Invalid local resource ${reference}`);
  return file;
}

function replaceOnce(source, target, replacement, file) {
  if (source.split(target).length !== 2) throw new Error(`Chrome adaptation needs updating for ${file}`);
  return source.replace(target, replacement);
}

function include(file) {
  if (files.has(file)) return;
  let contents = fs.readFileSync(path.join(root, file));
  if (file.endsWith(".js")) {
    let source = contents.toString("utf8");
    if (file === "background.js") {
      // Chrome has no response-stream filtering API. The DOM detector remains
      // responsible for startup positives and the bounded unknown fallback.
      source = `browser.browserAction.onClicked.addListener(() => {\n  browser.runtime.openOptionsPage().catch(() => {});\n});\n`;
    }
    source = patchContent(file, patchBackground(file, source));
    // New Chrome versions may expose their own browser namespace. Always
    // resolve shared code through the explicitly named compatibility facade.
    source = source.replace(/\bbrowser(?=\.|\?\.)/g, "AntiScrollChrome")
      .replace('typeof browser === "undefined"', 'typeof AntiScrollChrome === "undefined"');
    contents = source;
  } else if (file.endsWith(".css")) {
    contents = patchContent(file, contents.toString("utf8"));
  } else if (file.endsWith(".html")) {
    const source = contents.toString("utf8");
    const head = /<head>/i.exec(source);
    if (!head) throw new Error(`Missing HTML head in ${file}`);
    const newline = source.includes("\r\n") ? "\r\n" : "\n";
    contents = source.slice(0, head.index + head[0].length) + newline +
      '  <script defer src="../compat.js"></script>' + source.slice(head.index + head[0].length);
    if (file === "options/index.html") {
      contents = replaceOnce(contents, "extension for Zen Browser", "extension for Chrome", file);
    }
  }
  add(file, contents);

  // Follow local assets and links from extension pages, including the dashboard.
  if (file.endsWith(".html") || file.endsWith(".css")) {
    const pattern = file.endsWith(".html") ? /(?:src|href)=["']([^"']+)["']/gi : /url\(["']?([^"')]+)["']?\)/gi;
    for (const match of String(contents).matchAll(pattern)) {
      const reference = localReference(match[1], path.posix.dirname(file));
      if (reference) include(reference);
    }
  }
}

for (const file of [
  ...backgroundScripts,
  ...manifest.content_scripts.flatMap(script => [...script.js, ...script.css]),
  manifest.options_ui.page,
  ...firefox.web_accessible_resources,
  "LICENSE.txt",
  "assets/Montserrat-OFL.txt",
]) include(file);

function existingFiles(directory, prefix = "") {
  if (!fs.existsSync(directory)) return [];
  if (fs.realpathSync(directory) !== path.resolve(directory)) throw new Error(`Unexpected generated directory link: ${directory}`);
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) return existingFiles(path.join(directory, entry.name), relative + "/");
    if (!entry.isFile()) throw new Error(`Unexpected generated resource: ${relative}`);
    return [relative];
  });
}

function check() {
  const existing = existingFiles(destination);
  for (const [file, contents] of files) {
    if (!existing.includes(file) || !fs.readFileSync(path.join(destination, file)).equals(contents)) {
      throw new Error(`Missing or stale Chrome build file: ${file}. Run node chrome/build.mjs.`);
    }
  }
  for (const file of existing) {
    if (!files.has(file)) throw new Error(`Unexpected Chrome build file: ${file}.`);
  }
  console.log(`Verified AntiScroll Chrome ${manifest.version}: ${files.size} generated files.`);
}

try {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    const existing = existingFiles(destination);
    for (const [file, contents] of files) {
      const target = path.join(destination, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
    }
    for (const file of existing) {
      if (!files.has(file)) fs.unlinkSync(path.join(destination, file));
    }
    check();
    console.log(`Load unpacked from ${destination}`);
  } else if (args.length === 1 && args[0] === "--check") {
    check();
  } else {
    throw new Error("Usage: node chrome/build.mjs [--check]");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
