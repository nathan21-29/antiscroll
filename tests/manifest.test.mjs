import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';

const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));

test('gate assets run at document_start on top-level Instagram pages', async () => {
  assert.equal(manifest.manifest_version, 2);
  const content = manifest.content_scripts.find((entry) => entry.js?.includes('content/gate.js'));
  assert.ok(content, 'gate content script is registered');
  assert.equal(content.run_at, 'document_start');
  assert.equal(content.all_frames, false);
  assert.equal(content.css_origin, 'user');
  assert.ok(content.css?.includes('content/styles.css'), 'fail-closed CSS loads with the gate');
  assert.deepEqual(content.js, [
    'content/glow.js',
    'content/gate.js',
    'content/countdown.js',
    'content/detection.js',
    'shared/observation.js',
    'content/observation-session.js',
    'shared/routes.js',
    'content/navigation.js',
    'shared/challenge.js',
    'content/challenge.js',
    'content/controller.js',
  ]);
  assert.deepEqual(content.matches, [
    'https://www.instagram.com/*',
    'https://instagram.com/*',
  ]);
  for (const path of [...content.css, ...content.js]) {
    await access(new URL(`../${path}`, import.meta.url));
  }
});

test('host access stays scoped to Instagram and permissions support observation and authorization', async () => {
  assert.deepEqual(manifest.permissions, [
    'https://www.instagram.com/*',
    'https://instagram.com/*',
    'webRequest',
    'webRequestBlocking',
    'storage',
    'alarms',
    'webNavigation',
  ]);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.background.scripts, [
    'shared/unread.js', 'shared/graphql.js', 'background.js', 'shared/settings.js',
    'shared/state.js', 'shared/challenge.js', 'authorization.js',
  ]);
  for (const path of manifest.background.scripts) {
    await access(new URL(`../${path}`, import.meta.url));
  }
});

test('settings page is accessible through the extension options', async () => {
  assert.equal(manifest.options_ui.page, 'options/index.html');
  await access(new URL(`../${manifest.options_ui.page}`, import.meta.url));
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
