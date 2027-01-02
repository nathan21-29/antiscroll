import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));

test('gate assets run at document_start on top-level Instagram pages', () => {
  assert.equal(manifest.manifest_version, 2);
  const content = manifest.content_scripts.find((entry) => entry.js?.includes('content/gate.js'));
  assert.ok(content, 'gate content script is registered');
  assert.equal(content.run_at, 'document_start');
  assert.equal(content.all_frames, false);
  assert.equal(content.css_origin, 'user');
  assert.ok(content.css?.includes('content/styles.css'), 'fail-closed CSS loads with the gate');
  assert.deepEqual(content.js, [
    'shared/themes.js',
    'content/glow.js',
    'content/pause-appearance.js',
    'content/gate.js',
    'content/countdown.js',
    'content/detection.js',
    'shared/observation.js',
    'content/observation-session.js',
    'shared/routes.js',
    'content/navigation.js',
    'content/send-activity.js',
    'shared/challenge.js',
    'content/challenge.js',
    'content/usage.js',
    'content/controller.js',
  ]);
  assert.deepEqual(content.matches, [
    'https://www.instagram.com/*',
    'https://instagram.com/*',
  ]);
});

test('host access stays scoped to Instagram and YouTube, with independent early gates', () => {
  assert.deepEqual(manifest.permissions, [
    'https://www.instagram.com/*',
    'https://instagram.com/*',
    'https://www.youtube.com/*',
    'https://youtube.com/*',
    'https://m.youtube.com/*',
    'webRequest',
    'webRequestBlocking',
    'storage',
    'alarms',
    'webNavigation',
  ]);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.background.scripts, [
    'shared/unread.js', 'shared/graphql.js', 'shared/settings.js', 'background.js',
    'shared/themes.js', 'shared/profile.js', 'preferences-background.js',
    'shared/state.js', 'shared/challenge.js', 'shared/friction.js', 'shared/cooldown.js', 'shared/youtube-routes.js',
    'shared/youtube-budget.js', 'shared/usage.js', 'usage-background.js', 'authorization.js',
    'youtube-authorization.js',
  ]);
  const youtube = manifest.content_scripts.find(entry => entry.js.includes('content/youtube-controller.js'));
  assert.deepEqual(youtube.matches, ['https://www.youtube.com/*', 'https://youtube.com/*', 'https://m.youtube.com/*']);
  assert.equal(youtube.run_at, 'document_start');
  assert.equal(youtube.all_frames, false);
  assert.equal(youtube.css_origin, 'user');
  assert.deepEqual(youtube.css, ['content/youtube.css']);
  assert.ok(youtube.js.indexOf('content/glow.js') < youtube.js.indexOf('content/pause-appearance.js'));
  assert.ok(youtube.js.includes('content/pause-appearance.js'));
  assert.ok(youtube.js.indexOf('content/pause-appearance.js') < youtube.js.indexOf('content/youtube-gate.js'));
  assert.ok(youtube.js.indexOf('content/countdown.js') < youtube.js.indexOf('content/youtube-controller.js'));
  assert.ok(!youtube.js.includes('content/controller.js'));
});

test('settings page is accessible through the extension options', () => {
  assert.equal(manifest.options_ui.page, 'options/index.html');
  assert.equal(manifest.options_ui.open_in_tab, true);
  assert.equal(manifest.browser_action.default_title, 'AntiScroll settings');
  assert.equal(manifest.browser_action.default_popup, undefined);
});

test('the add-on, toolbar and settings favicon share the bundled lock icon', async () => {
  const iconPath = manifest.browser_action.default_icon;
  assert.equal(iconPath, 'assets/lock.svg');
  for (const size of ['16', '32', '48', '96']) assert.equal(manifest.icons[size], iconPath);
  const icon = await readFile(new URL(`../${iconPath}`, import.meta.url), 'utf8');
  assert.match(icon, /<svg\b[^>]*viewBox="0 0 64 64"/);
  const options = await readFile(new URL(`../${manifest.options_ui.page}`, import.meta.url), 'utf8');
  assert.match(options, /<link\s+rel="icon"[^>]*href="\.\.\/assets\/lock\.svg"/);
});

test('toolbar click opens the options page without changing observation', async () => {
  const source = await readFile(new URL('../background.js', import.meta.url), 'utf8');
  let click;
  let opened = 0;
  let observing = 0;
  runInNewContext(source, {
    browser: {
      browserAction: { onClicked: { addListener: listener => { click = listener; } } },
      runtime: { openOptionsPage: () => { opened++; return Promise.resolve(); }, onMessage: { addListener() {} } },
      webRequest: {},
    },
    AntiScrollGraphQL: { observe: () => { observing++; } },
    AntiScrollUnread: { classifyGraphQL() {} },
  });
  assert.equal(observing, 1);
  assert.equal(typeof click, 'function');
  click();
  assert.equal(opened, 1);
});

test('Firefox data consent metadata declares the local-only data practice', () => {
  assert.deepEqual(manifest.browser_specific_settings.gecko.data_collection_permissions, {
    required: ['none'],
  });
});

test('only the bundled font is exposed as a web-accessible resource', async () => {
  assert.deepEqual(manifest.web_accessible_resources, ['assets/montserrat-latin.woff2']);
  const font = await readFile(new URL('../assets/montserrat-latin.woff2', import.meta.url));
  assert.equal(font.subarray(0, 4).toString('ascii'), 'wOF2');
  const license = await readFile(new URL('../assets/Montserrat-OFL.txt', import.meta.url), 'utf8');
  assert.match(license, /SIL Open Font License, Version 1\.1/);
});

test('distribution licenses include the project and font license terms', async () => {
  const project = await readFile(new URL('../LICENSE.txt', import.meta.url), 'utf8');
  const font = await readFile(new URL('../assets/Montserrat-OFL.txt', import.meta.url), 'utf8');
  assert.match(project, /Apache License\s+Version 2\.0/);
  assert.match(project, /END OF TERMS AND CONDITIONS/);
  assert.match(font, /Copyright .*Montserrat/);
  assert.match(font, /DISCLAIMER/i);
});
