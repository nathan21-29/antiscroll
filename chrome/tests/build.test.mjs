import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const chromeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extension = path.join(chromeRoot, "extension");
const read = file => fs.readFileSync(path.join(extension, file), "utf8");
const manifest = JSON.parse(read("manifest.json"));
const firefox = JSON.parse(fs.readFileSync(path.join(chromeRoot, "..", "manifest.json"), "utf8"));

function files(directory = extension, prefix = "") {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) return files(path.join(directory, entry.name), relative + "/");
    assert.ok(entry.isFile(), `Unexpected entry ${relative}`);
    return [relative];
  }).sort();
}

function exists(file) {
  assert.ok(!file.startsWith("../") && !path.isAbsolute(file), `Invalid path: ${file}`);
  assert.ok(fs.statSync(path.join(extension, file)).isFile(), `Missing ${file}`);
}

function snapshot() {
  return files().map(file => {
    const contents = fs.readFileSync(path.join(extension, file));
    return [file, fs.statSync(path.join(extension, file)).mtimeMs,
      createHash("sha256").update(contents).digest("hex")];
  });
}

test("generated manifest has scoped MV3 permissions and valid resources", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, firefox.name);
  assert.equal(manifest.version, firefox.version);
  assert.equal(manifest.incognito, "not_allowed");
  assert.equal(manifest.minimum_chrome_version, "120");
  assert.deepEqual(manifest.permissions, ["storage", "alarms", "webNavigation"]);
  const hosts = firefox.permissions.filter(permission => permission.startsWith("https://"));
  assert.deepEqual(manifest.host_permissions, hosts);
  assert.ok(hosts.every(host => /^https:\/\/(?:www\.)?(?:instagram|youtube)\.com\/\*$|^https:\/\/m\.youtube\.com\/\*$/.test(host)));
  assert.deepEqual(manifest.web_accessible_resources, [{ resources: firefox.web_accessible_resources, matches: hosts }]);
  for (const resource of manifest.web_accessible_resources[0].resources) exists(resource);
  assert.equal(manifest.background.service_worker, "service-worker.js");
  exists(manifest.background.service_worker);
  exists(manifest.options_ui.page);
  assert.equal(manifest.options_ui.open_in_tab, true);
  assert.deepEqual(manifest.action.default_icon, manifest.icons);
  for (const size of [16, 32, 48, 128]) {
    const icon = manifest.icons[size];
    exists(icon);
    const png = fs.readFileSync(path.join(extension, icon));
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
    assert.equal(png[25], 6, "PNG must have an alpha channel");
  }
});

test("content and worker scripts preserve dependency order without Firefox interception", () => {
  assert.equal(manifest.content_scripts.length, firefox.content_scripts.length);
  for (const [index, script] of manifest.content_scripts.entries()) {
    const original = firefox.content_scripts[index];
    assert.deepEqual(script.js, ["compat.js", ...original.js.filter(file => file !== "shared/observation.js")]);
    assert.deepEqual(script.css, original.css);
    assert.deepEqual(script.matches, original.matches);
    assert.equal(script.run_at, "document_start");
    assert.equal(script.all_frames, false);
    assert.equal(Object.hasOwn(script, "css_origin"), false);
    for (const file of [...script.js, ...script.css]) exists(file);
  }
  const worker = read(manifest.background.service_worker);
  const imports = [...worker.matchAll(/"([^"]+\.js)"/g)].map(match => match[1]);
  assert.deepEqual(imports, ["compat.js", ...firefox.background.scripts.filter(file =>
    !["shared/unread.js", "shared/graphql.js"].includes(file))]);
  for (const file of imports) exists(file);
  for (const file of files().filter(file => file.endsWith(".js"))) {
    assert.doesNotMatch(read(file), /\b(?:webRequest|filterResponseData|onBeforeRequest)\b/, file);
  }
});

test("extension pages load the Chrome adapter first and local references resolve", () => {
  for (const page of [manifest.options_ui.page, "dashboard/index.html"]) {
    exists(page);
    const html = read(page);
    const scripts = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)];
    assert.ok(scripts.length > 1, page);
    assert.equal(scripts[0][1], "../compat.js", page);
    assert.match(scripts[0][0], /\bdefer\b/, page);
    for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/gi)) {
      const reference = match[1];
      if (/^(?:[a-z]+:|\/|#)/i.test(reference)) continue;
      exists(path.posix.normalize(path.posix.join(path.posix.dirname(page), reference.split(/[?#]/, 1)[0])));
    }
  }
  assert.match(read(manifest.options_ui.page), /extension for Chrome/);
});

test("build check is deterministic and leaves the generated package untouched", () => {
  const before = snapshot();
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = spawnSync(process.execPath, [path.join(chromeRoot, "build.mjs"), "--check"], {
      cwd: chromeRoot, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.match(result.stdout, /Verified AntiScroll Chrome/);
  }
  assert.deepEqual(snapshot(), before);
});
