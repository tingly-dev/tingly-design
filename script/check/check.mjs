#!/usr/bin/env node
// The one place that says what a check runs, shared by a person at the
// terminal and by GitHub CI: `script/check/<entry>` (see the shims beside this
// file) runs this script with the entry's name. It prints each command before
// it runs, times it, reports every failure and exits non-zero if one failed.
//
//   script/check/all               typecheck, unit tests + coverage, knip,
//                                  depcheck, architecture, bundle, host start, SDK install
//   script/check/type              pnpm typecheck
//   script/check/unit              pnpm test (unit tests + the coverage check)
//   script/check/architecture      source graph and public SDK boundary checks
//   script/check/lint-deps         pnpm knip, then pnpm depcheck
//   script/check/bundle            pnpm bundle, start it like a host, npm pack
//   script/check/e2e [suites…]     python3 e2e/run.py with the flags given
//   script/check/e2e --from-impact run the e2e suites pnpm verify derives from the diff
//   script/check/changed           pnpm verify --changed (the impact map)
//
// Every entry takes --dry-run (print the commands instead of running them) and
// --fail-fast (stop after the first failure; the default runs every step and
// reports all of them). The environment passes through untouched.
//
// Deliberately no third-party dependency and no shell-version assumptions:
// the entry points are POSIX sh and the logic is Node, so macOS and Linux
// behave the same and bash 5 is not needed.

import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const IS_WINDOWS = process.platform === 'win32';

const COLOR = process.stdout.isTTY && !process.env.NO_COLOR;
const dim = (s) => (COLOR ? `\x1b[2m${s}\x1b[0m` : s);
const green = (s) => (COLOR ? `\x1b[32m${s}\x1b[0m` : s);
const red = (s) => (COLOR ? `\x1b[31m${s}\x1b[0m` : s);
const yellow = (s) => (COLOR ? `\x1b[33m${s}\x1b[0m` : s);
const bold = (s) => (COLOR ? `\x1b[1m${s}\x1b[0m` : s);

const USAGE = `Usage: script/check/<entry> [options] [arguments]

Entries:
  all                  typecheck, unit tests + coverage, knip, depcheck, architecture, bundle
                       (with the host start and offline SDK install) — the CI check job
  type                 pnpm typecheck
  unit                 pnpm test (unit tests, the coverage/matrix check and
                       the impact-map check)
  architecture         Portal, lazy kinds, browser, workspace and SDK boundaries
  lint-deps            pnpm knip, then pnpm depcheck
  bundle               pnpm bundle, start it like a host, offline SDK install
  e2e [suites…]        python3 e2e/run.py; flags go through (--smoke, --shard I/N,
                       --skip S, --jobs N, --timeout N, --list, --real, --force)
  e2e --from-impact    ask the impact map (pnpm verify --changed --json) which
                       suites this diff needs, print its plan, run those; a
                       failed plan falls back to --smoke with a warning
  changed              pnpm verify --changed: the impact map (e2e/impact.json)
                       decides the checks and verify runs them

Options:
  --dry-run            print the commands instead of running them (for changed:
                       print verify's --json plan; that JSON stays the only
                       thing on stdout, the progress lines go to stderr)
  --fail-fast          stop at the first failure (default: run every step, report all)
  --e2e-smoke          (all) run the PR smoke subset after the static checks
  --expect-version V   (bundle) also check the host's ready line says V
  --offset N           (e2e) set DC_E2E_OFFSET to N
  -h, --help           this text

The environment is passed through: set PLAYWRIGHT_BROWSERS_PATH, DC_CHROME,
DC_CHROME_SANDBOX or DC_E2E_OFFSET the way pnpm e2e reads them.`;

function fail(message) {
  process.stderr.write(`${red('error')}: ${message}\n`);
  process.exit(2);
}

function quoteWin(arg) {
  return /[\s"]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

/** Command-line for display and for the Windows shell. */
function display(step) {
  if (step.display) return step.display;
  const env = step.env
    ? Object.entries(step.env).map(([k, v]) => `${k}=${v}`).join(' ')
    : '';
  const cwd = step.cwd ? `(cd ${step.cwd} && ` : '';
  const cmd = [step.cmd, ...step.args].map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ');
  return `${env ? `${env} ` : ''}${cwd}${cmd}${cwd ? ')' : ''}`;
}

function spawnStep(step) {
  if (step.run) return Promise.resolve(step.run());
  return new Promise((done) => {
    const cwd = step.cwd ? resolve(ROOT, step.cwd) : ROOT;
    const env = { ...process.env, ...(step.env || {}) };
    let child;
    if (IS_WINDOWS) {
      const line = [step.cmd, ...step.args].map(quoteWin).join(' ');
      child = spawn(line, { cwd, env, stdio: 'inherit', shell: true });
    } else {
      child = spawn(step.cmd, step.args, { cwd, env, stdio: 'inherit' });
    }
    child.on('error', (error) => done({ error }));
    child.on('exit', (code, signal) => done({ code, signal }));
  });
}

function pnpm(name, script) {
  return { name, cmd: 'pnpm', args: [script] };
}

function bundleSteps(flags) {
  const expected = flags.expectVersion;
  const smoke = {
    name: 'start the bundle like a host',
    cmd: 'bash',
    args: ['.github/scripts/smoke-bundle.sh', 'dist/tingly-design', ...(expected ? [expected] : [])],
  };
  if (IS_WINDOWS) smoke.skip = 'the host smoke is a POSIX shell script; run it under Git Bash or WSL';
  return [
    pnpm('bundle', 'bundle'),
    smoke,
    { name: 'install and consume the packed SDK offline', cmd: process.execPath, args: ['scripts/check-sdk.mjs'], ...(IS_WINDOWS && { skip: 'installed POSIX bin smoke' }) },
  ];
}

/** Split `--offset N` out of the e2e arguments (run.py does not know it) and return its env. */
function e2eEnv(args) {
  let offset;
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--offset') {
      if (args[i + 1] === undefined) fail('--offset needs a number');
      offset = args[i + 1];
      i += 1;
    } else if (arg.startsWith('--offset=')) {
      offset = arg.slice('--offset='.length);
    } else {
      rest.push(arg);
    }
  }
  return { rest, env: offset === undefined ? undefined : { DC_E2E_OFFSET: String(offset) } };
}

function e2eSteps(args) {
  const fromImpact = args.includes('--from-impact');
  const { rest, env } = e2eEnv(args.filter((arg) => arg !== '--from-impact'));
  if (!fromImpact) {
    return [{ name: `e2e${rest.length ? ` (${rest.join(' ')})` : ''}`, cmd: 'python3', args: ['e2e/run.py', ...rest], env }];
  }

  let base;
  const runArgs = [];
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--base') {
      if (rest[i + 1] === undefined) fail('--base needs a ref');
      base = rest[i + 1];
      i += 1;
    } else if (arg.startsWith('--base=')) {
      base = arg.slice('--base='.length);
    } else {
      runArgs.push(arg);
    }
  }
  const verifyArgs = ['verify', '--changed', '--json', ...(base ? ['--base', base] : [])];
  return [
    {
      name: `e2e (impact map${runArgs.length ? ` ${runArgs.join(' ')}` : ''})`,
      display: `pnpm ${verifyArgs.join(' ')} → python3 e2e/run.py <its suites> ${runArgs.join(' ')}`.trim(),
      env,
      run: () => runFromImpact(verifyArgs, runArgs, env),
    },
  ];
}

/**
 * The impact map is the one diff parser: ask verify for the plan, show it as
 * verify printed it, then run the suites it picked. A failed plan is a
 * warning with the smoke subset, never a reason to skip e2e.
 */
function runFromImpact(verifyArgs, runArgs, extraEnv) {
  const env = { ...process.env, ...(extraEnv || {}) };
  const shell = IS_WINDOWS ? { shell: true } : {};
  // `--silent` keeps pnpm's `> script` banner off stdout: this output is parsed
  // as JSON below, and with the banner present the parse always failed and the
  // plan silently fell back to --smoke.
  const plan = spawnSync('pnpm', ['--silent', ...verifyArgs], { cwd: ROOT, env, encoding: 'utf8', ...shell });
  if (plan.stdout) process.stdout.write(plan.stdout);
  if (plan.stderr) process.stderr.write(plan.stderr);

  let suites;
  if (plan.error) {
    process.stderr.write(`${yellow('warning')}: verify could not run (${plan.error.message}); falling back to --smoke\n`);
  } else if (plan.status !== 0) {
    process.stderr.write(`${yellow('warning')}: verify exited ${plan.status}; falling back to --smoke\n`);
  } else {
    try {
      suites = JSON.parse(plan.stdout).suites;
    } catch (error) {
      process.stderr.write(`${yellow('warning')}: verify printed no readable plan (${error.message}); falling back to --smoke\n`);
    }
  }
  if (!Array.isArray(suites) || suites.length === 0) suites = ['--smoke'];

  process.stdout.write(`\n${bold('▶')} e2e suites → ${suites.join(' ')}\n`);
  const result = spawnSync('python3', ['e2e/run.py', ...suites, ...runArgs], { cwd: ROOT, env, stdio: 'inherit', ...shell });
  return { code: result.status, signal: result.signal, error: result.error };
}

function packageScripts() {
  try {
    return JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).scripts || {};
  } catch {
    return {};
  }
}

/**
 * Machine-readable output: the result goes to stdout untouched, so the status
 * lines and pnpm's banner must not be there. This is `--json` (also injected by
 * `--dry-run`), `--list-suites` and `--markdown` (read as a step summary).
 * Everything else keeps the human report on stdout.
 */
const MACHINE_ARGS = ['--json', '--list-suites', '--markdown'];

function machineOutput(flags, rest) {
  if (flags.dryRun) return true;
  return rest.some((arg) => MACHINE_ARGS.some((name) => arg === name || arg.startsWith(`${name}=`)));
}

function changedSteps(args, dryRun, machine) {
  const scripts = packageScripts();
  if (!scripts.verify) {
    process.stderr.write(
      `${red('error')}: \`changed\` needs package.json's "verify" script (the impact map).\n\n` +
        'It delegates to `pnpm verify --changed` instead of parsing the diff on its own.\n' +
        'If this checkout predates the impact map, run `script/check/all` instead.\n',
    );
    process.exit(2);
  }
  const verifyArgs = ['verify', '--changed', ...(dryRun ? ['--json'] : []), ...args];
  return [
    {
      name: 'verify --changed',
      // `--silent` keeps pnpm's `> script` banner off stdout so the JSON and the
      // plan stay machine-readable; it is an implementation detail, not shown.
      cmd: 'pnpm',
      args: [...(machine ? ['--silent'] : []), ...verifyArgs],
      display: `pnpm ${verifyArgs.join(' ')}`,
    },
  ];
}

function buildSteps(command, flags, rest) {
  switch (command) {
    case 'type':
      requireNoArgs(rest, 'type');
      return [pnpm('typecheck', 'typecheck')];
    case 'unit':
      requireNoArgs(rest, 'unit');
      return [pnpm('unit tests + coverage', 'test')];
    case 'lint-deps':
      requireNoArgs(rest, 'lint-deps');
      return [pnpm('dead code (knip)', 'knip'), pnpm('package boundaries (depcheck)', 'depcheck')];
    case 'architecture':
      requireNoArgs(rest, 'architecture');
      return [{ name: 'architecture', cmd: process.execPath, args: ['script/check/arch/index.mjs'] }];
    case 'bundle':
      requireNoArgs(rest, 'bundle');
      return bundleSteps(flags);
    case 'e2e':
      return e2eSteps(rest);
    case 'changed':
      return changedSteps(rest, flags.dryRun, machineOutput(flags, rest));
    case 'all': {
      requireNoArgs(rest, 'all');
      const steps = [
        ...buildSteps('type', flags, []),
        ...buildSteps('unit', flags, []),
        ...buildSteps('lint-deps', flags, []),
        ...buildSteps('architecture', flags, []),
        ...buildSteps('bundle', flags, []),
      ];
      if (flags.e2eSmoke) steps.push(...e2eSteps(['--smoke']));
      return steps;
    }
    default:
      fail(`unknown entry \`${command}\`.\n\n${USAGE}`);
  }
}

function requireNoArgs(args, command) {
  if (args.length) fail(`\`${command}\` takes no arguments (got: ${args.join(' ')}).`);
}

function parse(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--fail-fast') flags.failFast = true;
    else if (arg === '--e2e-smoke') flags.e2eSmoke = true;
    else if (arg === '--expect-version') {
      if (argv[i + 1] === undefined) fail('--expect-version needs a version');
      flags.expectVersion = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--expect-version=')) flags.expectVersion = arg.slice('--expect-version='.length);
    else if (arg === '-h' || arg === '--help') flags.help = true;
    else rest.push(arg);
  }
  return { flags, rest };
}

function humanTime(ms) {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  const rest = Math.round(s - m * 60);
  return `${m}m ${String(rest).padStart(2, '0')}s`;
}

async function main() {
  const [command, ...argv] = process.argv.slice(2);
  if (!command || command === '-h' || command === '--help') {
    process.stdout.write(`${USAGE}\n`);
    process.exit(command ? 0 : 2);
  }

  const { flags, rest } = parse(argv);
  if (flags.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }

  const steps = buildSteps(command, flags, rest).filter(Boolean);

  if (flags.dryRun && command !== 'changed') {
    process.stdout.write(`${bold(`Dry run: ${command}`)} — ${steps.length} command${steps.length === 1 ? '' : 's'}, in this order\n`);
    steps.forEach((step, i) => {
      const skipped = step.skip ? yellow(`  (skipped: ${step.skip})`) : '';
      process.stdout.write(`  ${String(i + 1).padStart(2)}. ${step.name.padEnd(32)} ${dim(display(step))}${skipped}\n`);
    });
    return;
  }

  // With a machine-readable result, the progress report goes to stderr so a
  // pipe or `>> $GITHUB_STEP_SUMMARY` receives only the JSON / plan. A person
  // at the terminal still sees both streams, the same as before.
  const machine = command === 'changed' && machineOutput(flags, rest);
  const status = machine ? process.stderr : process.stdout;
  const say = (text) => status.write(text);

  say(`${bold(`check ${command}`)} — ${steps.length} step${steps.length === 1 ? '' : 's'}\n`);
  const started = Date.now();
  const results = [];

  for (const step of steps) {
    if (step.skip) {
      say(`\n${yellow('skip')} ${step.name} ${dim(`— ${step.skip}`)}\n`);
      results.push({ step, skipped: true });
      continue;
    }
    say(`\n${bold('▶')} ${step.name} ${dim(`— ${display(step)}`)}\n`);
    const begin = Date.now();
    const outcome = await spawnStep(step);
    const ms = Date.now() - begin;
    if (outcome.error) {
      say(`${red('✘')} ${step.name} ${dim(`— ${outcome.error.message}`)}\n`);
      results.push({ step, failed: true, detail: outcome.error.message, ms });
      if (flags.failFast) break;
      continue;
    }
    if (outcome.code === 0) {
      say(`${green('✔')} ${step.name} ${dim(`— ${humanTime(ms)}`)}\n`);
      results.push({ step, ms });
      continue;
    }
    const detail = outcome.signal ? `signal ${outcome.signal}` : `exit ${outcome.code}`;
    say(`${red('✘')} ${step.name} ${dim(`— ${detail}, ${humanTime(ms)}`)}\n`);
    results.push({ step, failed: true, detail, ms });
    if (flags.failFast) break;
  }

  const elapsed = Date.now() - started;
  const failed = results.filter((r) => r.failed);
  const skipped = results.filter((r) => r.skipped);
  const passed = results.filter((r) => !r.failed && !r.skipped);

  say(`\n${'─'.repeat(60)}\n`);
  if (failed.length === 0) {
    say(
      `${green(bold(`✔ ${passed.length} passed`))}${skipped.length ? dim(`, ${skipped.length} skipped`) : ''} — ${humanTime(elapsed)}\n`,
    );
    return;
  }
  say(`${red(bold(`✘ ${failed.length} of ${results.length} failed`))} — ${humanTime(elapsed)}\n`);
  for (const result of failed) {
    say(`  ${red('✘')} ${result.step.name} ${dim(`(${result.detail})`)}\n`);
  }
  process.exit(1);
}

main().catch((error) => {
  process.stderr.write(`${red('error')}: ${error.stack || error.message}\n`);
  process.exit(1);
});
