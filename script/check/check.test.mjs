// The output modes of `script/check/changed`: a machine reads stdout, a person reads the terminal.
// `--files` is passed to verify so the plan does not depend on the checkout's diff. Run by `pnpm test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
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

function stub(dir, name, body) {
  const file = join(dir, name);
  writeFileSync(file, body);
  chmodSync(file, 0o755);
  return file;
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

test('--from-impact parses the plan instead of falling back to smoke', () => {
  const bin = mkdtempSync(join(tmpdir(), 'dc-check-'));
  try {
    // pnpm prints its `> script` banner on stdout unless `--silent` is passed, which is
    // exactly what used to break the plan's JSON.parse in runFromImpact.
    stub(bin, 'pnpm', `#!/bin/sh
if [ "$1" = "--silent" ]; then
  shift
else
  echo "> tingly-design@0.1.0 verify"
  echo "> node scripts/verify.mjs $*"
fi
echo '{"suites":["delete","search"],"impactSuites":["delete","search"],"budget":{"seconds":1,"maxSeconds":900,"over":false,"impactSuites":2,"maxImpactSuites":8},"files":[],"reasons":{},"fallbackFiles":[],"baseline":{"affected":false,"files":[]}}'
`);
    const argsFile = join(bin, 'python-args');
    stub(bin, 'python3', `#!/bin/sh
printf '%s\\n' "$*" > "$FAKE_PYTHON_ARGS"
`);
    const result = spawnSync(process.execPath, [CHECK, 'e2e', '--from-impact', '--list'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        NO_COLOR: '1',
        PATH: `${bin}${delimiter}${process.env.PATH}`,
        FAKE_PYTHON_ARGS: argsFile,
      },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.doesNotMatch(result.stderr, /no readable plan/, 'the plan must be parsed, not fall back');
    assert.match(result.stdout, /e2e suites → delete search/);
    assert.equal(readFileSync(argsFile, 'utf8').trim(), 'e2e/run.py delete search --list');
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});

test('all includes the standalone architecture gate once', () => {
  for (const command of ['architecture', 'all']) {
    const result = spawnSync(process.execPath, [CHECK, command, '--dry-run'], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.split('script/check/arch/index.mjs').length, 2);
  }
});
