// Shared by scripts/verify.mjs (the CLI) and scripts/check-impact.mjs (the map check).
// Reads the source of truth from e2e/run.py and e2e/impact.json, so a suite or a map entry has one home.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const E2E_SUITE_FILE = /^e2e\/([a-z0-9_]+)\.py$/;
const E2E_HELPERS = new Set(['run', 'common', 'mock_anthropic', 'mock_images']);
const E2E_FALLBACK = 15;

export function readManifest(root = process.cwd()) {
  const runPy = readFileSync(join(root, 'e2e', 'run.py'), 'utf8');
  const suitesBlock = /^SUITES = \{([\s\S]*?)^\}/m.exec(runPy);
  if (!suitesBlock) throw new Error('cannot read SUITES from e2e/run.py');
  const suites = new Map([...suitesBlock[1].matchAll(/'([\w-]+)':\s*'([\w-]+)'/g)].map((m) => [m[1], m[2]]));
  const smokeBlock = /^SMOKE = \[([\s\S]*?)\]/m.exec(runPy);
  const smoke = smokeBlock ? [...smokeBlock[1].matchAll(/'([\w-]+)'/g)].map((m) => m[1]) : [];
  const weightsBlock = /^WEIGHTS = \{([\s\S]*?)^WEIGHT_DEFAULT/m.exec(runPy);
  const weights = new Map();
  if (weightsBlock) for (const m of weightsBlock[1].matchAll(/'([\w-]+)':\s*(\d+)/g)) weights.set(m[1], Number(m[2]));
  return { suites, smoke, weights, defaultWeight: E2E_FALLBACK };
}

export function readMap(root = process.cwd()) {
  return JSON.parse(readFileSync(join(root, 'e2e', 'impact.json'), 'utf8'));
}

export function globToRegExp(glob) {
  let re = '^';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(re + '$');
}

export function trackedFiles(root = process.cwd()) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
}

export function defaultBase(root = process.cwd()) {
  for (const ref of ['origin/main', 'main']) {
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: root, stdio: 'ignore' });
      return ref;
    } catch {
      // try the next one
    }
  }
  return 'HEAD';
}

export function changedFiles(root, base) {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', base], { cwd: root, stdio: 'ignore' });
  } catch {
    throw new Error(`unknown base ref "${base}"; pass --base <ref>`);
  }
  const run = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  return [...new Set([
    ...run(['diff', '--name-only', '--diff-filter=ACMRT', base]),
    ...run(['ls-files', '--others', '--exclude-standard']),
  ])].sort();
}

function e2eSuiteOf(file, manifest) {
  const m = E2E_SUITE_FILE.exec(file);
  return m && manifest.suites.has(m[1]) ? m[1] : null;
}

function isE2eHelper(file) {
  const m = /^e2e\/([a-z0-9_]+)\.py$/.exec(file);
  if (m && E2E_HELPERS.has(m[1])) return true;
  return /^e2e\/(fixtures|fake-claude|__pycache__)\//.test(file) || file === 'e2e/coverage.json' || file === 'e2e/impact.json';
}

// resolvePlan({ root, map, files, suites, all }) -> the suites to run, why, the baseline impact and the budget.
// `files` is the changed-file list; `suites` is an explicit selection; `all` selects every suite but the real one.
export function resolvePlan({ root = process.cwd(), map = readMap(root), manifest = readManifest(root), files = [], suites = [], all = false }) {
  const order = [...manifest.suites.keys()];
  const selected = [];
  const reasons = new Map();
  const add = (suite, why) => {
    if (!manifest.suites.has(suite)) return;
    if (!reasons.has(suite)) {
      reasons.set(suite, []);
      selected.push(suite);
    }
    if (!reasons.get(suite).includes(why)) reasons.get(suite).push(why);
  };
  const fileReports = [];
  const baselineFiles = new Set();
  const fallbackFiles = [];
  let kind = 'changed';

  if (all) {
    kind = 'all';
    for (const [suite, group] of manifest.suites) if (group !== 'real') add(suite, 'all');
  } else if (suites.length) {
    kind = 'explicit';
    for (const suite of suites) {
      if (!manifest.suites.has(suite)) throw new Error(`unknown suite "${suite}"; see python3 e2e/run.py --list`);
      add(suite, 'explicit');
    }
  } else {
    for (const suite of manifest.smoke) add(suite, 'smoke');
    const rules = (map.rules ?? []).map((rule) => ({ ...rule, matchers: rule.paths.map(globToRegExp) }));
    for (const file of files) {
      const matched = rules.filter((rule) => rule.matchers.some((re) => re.test(file)));
      const suiteOfFile = e2eSuiteOf(file, manifest);
      const helper = isE2eHelper(file);
      if (!matched.length && !suiteOfFile && !helper) {
        fallbackFiles.push(file);
        if (map.fallback?.baseline) baselineFiles.add(file);
        fileReports.push({ path: file, rules: [], suites: [], fallback: true });
        continue;
      }
      const fileSuites = [];
      for (const rule of matched) {
        for (const suite of rule.suites) {
          add(suite, `${rule.area}: ${file}`);
          fileSuites.push(suite);
        }
        if (rule.baseline) baselineFiles.add(file);
      }
      if (suiteOfFile) {
        add(suiteOfFile, `suite file: ${file}`);
        fileSuites.push(suiteOfFile);
      }
      if (helper) for (const suite of manifest.smoke) add(suite, `e2e helper: ${file}`);
      fileReports.push({ path: file, rules: matched.map((rule) => rule.area), suites: [...new Set(fileSuites)], fallback: false });
    }
  }

  selected.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const smoke = selected.filter((suite) => manifest.smoke.includes(suite));
  const impactSuites = selected.filter((suite) => !manifest.smoke.includes(suite));
  const weight = (suite) => manifest.weights.get(suite) ?? manifest.defaultWeight;
  const seconds = selected.reduce((sum, suite) => sum + weight(suite), 0);
  const budget = {
    seconds,
    maxSeconds: map.budget?.maxSeconds ?? 900,
    impactSuites: impactSuites.length,
    maxImpactSuites: map.budget?.maxImpactSuites ?? 8,
  };
  budget.over = budget.seconds > budget.maxSeconds || budget.impactSuites > budget.maxImpactSuites;

  return {
    kind,
    files: fileReports,
    suites: selected,
    smoke,
    impactSuites,
    reasons: Object.fromEntries(reasons),
    baseline: { affected: baselineFiles.size > 0, files: [...baselineFiles].sort() },
    fallbackFiles,
    budget,
    nightlyOnly: map.nightlyOnly ?? {},
  };
}

export function formatPlan(plan, { markdown = false } = {}) {
  const suites = plan.suites.join(', ') || '(none)';
  const impact = plan.impactSuites.join(', ') || '(none)';
  const budget = plan.budget.over
    ? `~${plan.budget.seconds}s / ${plan.budget.maxSeconds}s, ${plan.budget.impactSuites} / ${plan.budget.maxImpactSuites} impact suites — over budget (warning only)`
    : `~${plan.budget.seconds}s / ${plan.budget.maxSeconds}s, ${plan.budget.impactSuites} / ${plan.budget.maxImpactSuites} impact suites`;
  if (markdown) {
    const lines = ['### Verification plan', '', `**Suites (${plan.suites.length}):** ${suites}`, '', `**Impact additions:** ${impact}`, '', `**Budget:** ${budget}`];
    if (plan.files.length) {
      lines.push('', '| Changed file | Rule | Suites |', '|---|---|---|');
      for (const file of plan.files) {
        lines.push(`| \`${file.path}\` | ${file.rules.join(', ') || (file.fallback ? 'FALLBACK' : 'suite file')} | ${file.suites.join(', ') || 'smoke'} |`);
      }
    }
    if (plan.fallbackFiles.length) lines.push('', `**Fallback (no rule):** ${plan.fallbackFiles.map((f) => `\`${f}\``).join(', ')} — runs the full smoke subset; add a rule or explain in the PR.`);
    if (plan.baseline.affected) lines.push('', `**Baseline:** affected by ${plan.baseline.files.length} file(s); recording stays manual (see .design/verification-baseline.md).`);
    return lines.join('\n');
  }
  const lines = [`verify: ${plan.kind}`, `  suites (${plan.suites.length}): ${suites}`, `  impact additions: ${impact}`, `  budget: ${budget}`];
  for (const file of plan.files) {
    lines.push(`  ${file.fallback ? 'FALLBACK' : file.rules.join(', ') || 'suite'}  ${file.path}${file.suites.length ? ` → ${file.suites.join(', ')}` : ''}`);
  }
  if (plan.fallbackFiles.length) lines.push(`  WARNING: ${plan.fallbackFiles.length} changed file(s) matched no rule; the full smoke subset runs. Add a rule or explain in the PR.`);
  if (plan.baseline.affected) lines.push(`  baseline: affected by ${plan.baseline.files.length} file(s); recording stays manual (see .design/verification-baseline.md)`);
  return lines.join('\n');
}
