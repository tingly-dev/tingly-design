#!/usr/bin/env node
// Link a change to the checks it must run. `pnpm verify --changed` reads the diff, maps it through
// e2e/impact.json, adds the smoke subset, and (unless --dry-run) runs the core checks and those e2e suites.
// Machine-readable first: --json prints the plan, --list-suites prints one line of suite names.
//
//   pnpm verify --changed                  run the core checks and the computed e2e set
//   pnpm verify --changed --dry-run        print what would run, why, and the budget (no commands)
//   pnpm verify --changed --json           the same plan as JSON (script friendly)
//   pnpm verify --changed --list-suites    suite names only (for a CI script)
//   pnpm verify --all                      every suite but the real one (delegate)
//   pnpm verify attach chat_panel          exactly these suites
//   pnpm verify --suites attach,chat_panel the same, for a script
//   pnpm verify baseline-debt              read-only: baseline-affecting commits since the last recording
// See .design/verification-baseline.md and e2e/impact.json.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baselineDebt, changedFiles, defaultBase, formatPlan, readManifest, readMap, resolvePlan } from './verify-lib.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const HELP = `Usage: pnpm verify [--changed|--all|baseline-debt] [options] [suite...]

  --changed              derive the suites from the diff (default)
  --all                  every suite but the real one (delegate)
  --suites a,b,c         run exactly these suites
  --base <ref>           diff against ref (default: origin/main, then main)
  --files a,b,c          use these changed files instead of git (for tests and scripts)
  --dry-run, --plan      print the plan only; run nothing
  --json                 print the plan as JSON; run nothing
  --markdown             print the plan as a Markdown summary
  --list-suites          print the suite names on one line; run nothing
  --no-core              do not run pnpm test/typecheck/knip/depcheck/architecture
  --no-e2e               do not run the e2e suites
  baseline-debt          read-only list of baseline-affecting commits since the last recording
  -h, --help             this text`;

function fail(message) {
  console.error(`verify: ${message}`);
  process.exit(2);
}

function parseList(value) {
  return value.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
}

const opts = {
  mode: 'changed', base: null, files: null, suites: [], dryRun: false, json: false, markdown: false,
  list: false, noCore: false, noE2e: false, all: false,
};
const positional = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  const value = () => {
    if (arg.includes('=')) return arg.slice(arg.indexOf('=') + 1);
    if (i + 1 >= argv.length) fail(`${arg} needs a value`);
    return argv[++i];
  };
  if (arg === '-h' || arg === '--help') { console.log(HELP); process.exit(0); }
  else if (arg === '--changed') opts.mode = 'changed';
  else if (arg === '--all') opts.all = true;
  else if (arg === '--dry-run' || arg === '--plan') opts.dryRun = true;
  else if (arg === '--json') { opts.json = true; opts.dryRun = true; }
  else if (arg === '--markdown') opts.markdown = true;
  else if (arg === '--list-suites') { opts.list = true; opts.dryRun = true; }
  else if (arg === '--no-core') opts.noCore = true;
  else if (arg === '--no-e2e') opts.noE2e = true;
  else if (arg === '--base' || arg.startsWith('--base=')) opts.base = value();
  else if (arg === '--files' || arg.startsWith('--files=')) opts.files = parseList(value());
  else if (arg === '--suites' || arg.startsWith('--suites=')) opts.suites.push(...parseList(value()));
  else if (arg === 'baseline-debt' && positional.length === 0) opts.mode = 'baseline-debt';
  else if (arg.startsWith('-')) fail(`unknown option ${arg}\n\n${HELP}`);
  else positional.push(arg);
}

for (const name of positional) {
  if (opts.mode === 'baseline-debt') fail(`unknown argument ${name}`);
  opts.suites.push(name);
}
if (opts.all && opts.suites.length) fail('--all and an explicit suite list cannot be combined');

const manifest = readManifest(ROOT);
const map = readMap(ROOT);

if (opts.mode === 'baseline-debt') {
  const debt = baselineDebt(ROOT, map);
  if (opts.json) {
    console.log(JSON.stringify(debt, null, 2));
    process.exit(0);
  }
  if (!debt.recorded) {
    console.log(`baseline debt: ${debt.reason}`);
    process.exit(0);
  }
  const when = debt.recorded.replace('T', ' ').replace(/(\.\d+)?Z$/, ' UTC');
  console.log(`baseline debt: recorded ${when}${debt.source ? ` from ${debt.source}` : ''}`);
  if (!debt.commits.length) {
    console.log('  no baseline-affecting commit since the last recording');
    process.exit(0);
  }
  const areas = Object.entries(debt.areas).map(([area, count]) => `${area} (${count})`).join(', ');
  console.log(`  ${debt.commits.length} commit(s) touch baseline paths: ${areas}`);
  for (const commit of debt.commits) console.log(`  ${commit.hash} ${commit.at.slice(0, 10)} ${commit.subject} — ${commit.areas.join(', ')}`);
  console.log('  recording stays manual: run the E2E patrol workflow with "record baselines" when the batch is ready.');
  process.exit(0);
}

let plan;
try {
  if (opts.all) {
    plan = resolvePlan({ root: ROOT, map, manifest, all: true });
  } else if (opts.suites.length) {
    plan = resolvePlan({ root: ROOT, map, manifest, suites: opts.suites });
  } else {
    const base = opts.base ?? defaultBase(ROOT);
    const files = opts.files ?? changedFiles(ROOT, base);
    plan = resolvePlan({ root: ROOT, map, manifest, files });
    plan.base = base;
  }
} catch (error) {
  fail(error.message);
}

if (opts.list) {
  console.log(plan.suites.join(' '));
  process.exit(0);
}
if (opts.json) {
  console.log(JSON.stringify(plan, null, 2));
  process.exit(0);
}

console.log(formatPlan(plan, { markdown: opts.markdown }));
if (plan.budget.over) {
  const message = `verify: over budget (~${plan.budget.seconds}s / ${plan.budget.maxSeconds}s, ${plan.budget.impactSuites} / ${plan.budget.maxImpactSuites} impact suites); this is a warning, not a failure`;
  console.error(`WARNING: ${message}`);
  // --markdown is appended to $GITHUB_STEP_SUMMARY, where a workflow command would be plain text;
  // the budget line in the plan already says it is over, so keep the summary clean.
  if (process.env.GITHUB_ACTIONS === 'true' && !opts.markdown) console.log(`::warning title=verify::${message}`);
}
if (opts.dryRun) process.exit(0);

function run(command, args) {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });
  if (result.error) fail(`${command}: ${result.error.message}`);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (!opts.noCore) {
  run('pnpm', ['test']);
  run('pnpm', ['typecheck']);
  run('pnpm', ['knip']);
  run('pnpm', ['depcheck']);
  run(process.execPath, ['script/check/check.mjs', 'architecture']);
}
if (!opts.noE2e && plan.suites.length) {
  run(process.env.PYTHON ?? 'python3', ['e2e/run.py', ...plan.suites]);
}
