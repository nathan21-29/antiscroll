import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const packageScript = fileURLToPath(new URL('../scripts/package.mjs', import.meta.url));
const cwd = path.dirname(path.dirname(packageScript));

test('release package allowlist and local references pass without writing an archive', () => {
  const output = execFileSync(process.execPath, [packageScript, '--check'], { cwd, encoding: 'utf8' });
  assert.match(output, /Verified AntiScroll 0\.1\.0: 27 production files/);
});

test('release package CLI rejects incomplete or conflicting output options', () => {
  for (const args of [['--out'], ['--out', '--check'], ['--check', '--out', 'beta.zip'], ['--unknown'], ['--out', 'beta.txt']]) {
    const result = spawnSync(process.execPath, [packageScript, ...args], { cwd, encoding: 'utf8' });
    assert.equal(result.status, 2, `${args.join(' ')} should return usage error`);
    assert.match(result.stderr, /Usage:|--out needs|archive destination must have a \.zip extension/);
  }
});
