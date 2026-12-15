import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixture } from './fixtures/workspace.mjs';

function run(broken, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'arch-'));
  const cwd = process.cwd();
  try {
    process.chdir(root);
    fixture(broken, options);
    return spawnSync(process.execPath, [fileURLToPath(new URL('../index.mjs', import.meta.url))], { encoding: 'utf8' });
  } finally {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  }
}

test('lazy store and kinds, type imports and package subpaths are legal', () => {
  const result = run(false);
  assert.equal(result.status, 0, result.stderr);
});

test('report the chain for every violated boundary in one pass', () => {
  const { status, stderr } = run(true);
  assert.equal(status, 1);
  assert.match(stderr, /portal-static.*main.tsx.*App.tsx.*bridge.ts.*store\/index.ts/);
  assert.match(stderr, /kind-lazy.*Console.tsx.*DocsApp.tsx/);
  assert.match(stderr, /browser-safe.*theme.ts.*(?:node:)?fs/);
  assert.match(stderr, /browser-safe.*theme.ts.*path/);
  assert.match(stderr, /browser-safe.*theme.ts.*apps\/editor/);
  assert.match(stderr, /workspace-declared.*theme.ts.*@dc\/missing/);
  assert.match(stderr, /sdk-public.*sdk\/create.tsx.*Private/);
  assert.match(stderr, /sdk-public.*sdk\/preview.tsx.*Private/);
  assert.match(stderr, /sdk-public.*sdk\/portal.ts.*Private/);
  assert.match(stderr, /sdk-public.*sdk\/index.ts.*Private/);
  assert.match(stderr, /sdk-public.*contract.ts.*theme/);
});

test('a public SDK module that does not exist is reported once', () => {
  const { status, stderr } = run(false, { missing: 'apps/editor/src/sdk/portal.ts' });
  assert.equal(status, 1);
  const reported = stderr.split('\n').filter(line => /sdk-public.*sdk\/portal\.ts.*missing SDK module/.test(line));
  assert.equal(reported.length, 1, stderr);
});
