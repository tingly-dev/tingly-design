// The output modes of `script/check/changed`: a machine reads stdout, a person reads the terminal.
// `--files` is passed to verify so the plan does not depend on the checkout's diff. Run by `pnpm test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const CHECK = resolve(ROOT, 'script/check/check.mjs');
const FILES = ['--files', 'package.json'];

function changed(args) {
  const result = spawnSync(process.execPath, [CHECK, 'changed', ...args, ...FILES], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  assert.equal(result.status, 0, `changed exited ${result.status}\n${result.stderr}\n${result.stdout}`);
  return result;
}

test('--json leaves only the plan on stdout', () => {
  const { stdout, stderr } = changed(['--json']);
  const plan = JSON.parse(stdout);
  assert.ok(Array.isArray(plan.suites), 'stdout is verify\'s JSON plan');
  assert.doesNotMatch(stdout, /^> /m, 'pnpm\'s script banner is not on stdout');
  assert.doesNotMatch(stdout, /check changed/, 'the status line is not on stdout');
  assert.match(stderr, /check changed/, 'the status line goes to stderr');
});

test('--plan --markdown leaves only the summary on stdout', () => {
  const { stdout, stderr } = changed(['--plan', '--markdown']);
  assert.match(stdout, /^### Verification plan$/m, 'stdout is verify\'s Markdown summary');
  assert.doesNotMatch(stdout, /check changed/);
  assert.doesNotMatch(stdout, /▶ verify/);
  assert.doesNotMatch(stdout, /^> /m, 'pnpm\'s script banner is not on stdout');
  assert.match(stderr, /check changed/, 'the status line goes to stderr');
});

test('--dry-run still narrates what it is doing', () => {
  const { stdout, stderr } = changed(['--dry-run']);
  // stdout carries verify's JSON plan (the injected --json), so a pipe stays parseable ...
  assert.ok(Array.isArray(JSON.parse(stdout).suites));
  // ... while the terminal still gets the step, its command line and the result.
  assert.match(stderr, /check changed/);
  assert.match(stderr, /▶ verify --changed — pnpm verify --changed --json/);
  assert.match(stderr, /✔ 1 passed/);
});
