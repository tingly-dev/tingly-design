// Checks the link itself: the three real scenarios that previously slipped through, the fallback,
// the e2e-suite mapping and the budget. Run by `pnpm test`; the map's own validity is check-impact.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { globToRegExp, formatPlan, readManifest, readMap, resolvePlan } from './verify-lib.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const manifest = readManifest(ROOT);
const map = readMap(ROOT);
const planFor = (files, extra = {}) => resolvePlan({ root: ROOT, map, manifest, files, ...extra });
const suiteSet = (plan) => new Set(plan.suites);

test('the manifest reads the suites and the smoke subset', () => {
  // the count grows with every suite, so it is not pinned: the manifest must be non-trivial and hold the suites the smoke subset names
  assert.ok(manifest.suites.size >= 80, `only ${manifest.suites.size} suites read`);
  for (const name of manifest.smoke) assert.ok(manifest.suites.has(name), `smoke names ${name}, which is not a suite`);
  assert.deepEqual(manifest.smoke, ['e2e', 'slides', 'present', 'slide_layouts', 'ds', 'dash', 'docs', 'motion', 'search', 'palette', 'run_feed']);
  assert.equal(manifest.weights.get('baseline'), 60);
});

test('a RequestBar change selects attach and the chat/pane suites', () => {
  const plan = planFor(['apps/editor/src/components/RequestBar.tsx']);
  for (const suite of ['attach', 'chat_panel', 'chat_interject', 'side_resize', 'follow_up', 'run_feed']) {
    assert.ok(suiteSet(plan).has(suite), `${suite} should run for a RequestBar change`);
  }
  assert.ok(plan.baseline.affected);
  assert.equal(plan.fallbackFiles.length, 0);
});

test('a layer-tree change selects delete and layers (#695)', () => {
  const plan = planFor(['apps/editor/src/components/panel/layers/LayerTree.tsx']);
  for (const suite of ['delete', 'layers', 'files', 'multi_select']) {
    assert.ok(suiteSet(plan).has(suite), `${suite} should run for a layer-tree change`);
  }
  assert.ok(plan.baseline.affected);
});

test('a preview change selects preview and the shell suites', () => {
  const plan = planFor(['apps/editor/src/preview.ts']);
  for (const suite of ['preview', 'launcher', 'i18n']) assert.ok(suiteSet(plan).has(suite), `${suite} should run for a preview change`);
  assert.equal(plan.fallbackFiles.length, 0);
});

test('a docs change selects docs', () => {
  const plan = planFor(['apps/editor/src/components/docs/DocEditor.tsx']);
  assert.ok(suiteSet(plan).has('docs'));
  assert.ok(plan.baseline.affected);
});

test('an unknown path falls back to the full smoke subset and is reported', () => {
  const plan = planFor(['apps/editor/src/components/Unknown.tsx']);
  assert.deepEqual([...suiteSet(plan)].sort(), [...manifest.smoke].sort());
  assert.deepEqual(plan.fallbackFiles, ['apps/editor/src/components/Unknown.tsx']);
  assert.ok(plan.baseline.affected);
  assert.match(formatPlan(plan), /FALLBACK/);
});

test('an e2e suite file selects itself; a helper selects smoke', () => {
  assert.ok(suiteSet(planFor(['e2e/delete.py'])).has('delete'));
  const helper = planFor(['e2e/common.py']);
  assert.deepEqual([...suiteSet(helper)].sort(), [...manifest.smoke].sort());
  assert.equal(helper.fallbackFiles.length, 0);
});

test('--all keeps every suite but the real one', () => {
  const plan = resolvePlan({ root: ROOT, map, manifest, all: true });
  assert.equal(plan.suites.length, manifest.suites.size - 1);
  assert.ok(!plan.suites.includes('delegate'));
  assert.ok(plan.suites.includes('baseline'));
  assert.ok(plan.suites.includes('perf'));
});

test('an explicit suite list is not widened by smoke', () => {
  const plan = resolvePlan({ root: ROOT, map, manifest, suites: ['attach', 'chat_panel'] });
  assert.deepEqual(plan.suites, ['attach', 'chat_panel']);
});

test('the budget warns without failing or truncating', () => {
  const tight = { ...map, budget: { maxSeconds: 1, maxImpactSuites: 0 } };
  const plan = resolvePlan({ root: ROOT, map: tight, manifest, files: ['apps/editor/src/components/RequestBar.tsx'] });
  assert.equal(plan.budget.over, true);
  assert.ok(plan.suites.includes('attach'));
  assert.match(formatPlan(plan), /over budget \(warning only\)/);
});

test('the glob matcher treats ** across folders and * inside one', () => {
  assert.ok(globToRegExp('apps/editor/src/components/canvas/**').test('apps/editor/src/components/canvas/Board.tsx'));
  assert.ok(globToRegExp('packages/core/src/doc*.ts').test('packages/core/src/docLook.ts'));
  assert.ok(globToRegExp('packages/core/src/doc*.ts').test('packages/core/src/docs.ts'));
  assert.ok(!globToRegExp('packages/core/src/doc*.ts').test('packages/core/src/wechat.ts'));
  assert.ok(!globToRegExp('apps/*/x.ts').test('apps/editor/src/x.ts'));
});

test('the Markdown plan names the suites, the budget and the baseline', () => {
  const text = formatPlan(planFor(['apps/editor/src/components/RequestBar.tsx']), { markdown: true });
  assert.match(text, /### Verification plan/);
  assert.match(text, /attach/);
  assert.match(text, /\*\*Why:\*\*/);
  assert.match(text, /Budget/);
  assert.match(text, /Baseline/);
});

test('a Markdown plan for CI keeps the annotation out of the job summary', () => {
  const result = spawnSync(process.execPath, [
    'scripts/verify.mjs', '--files', 'apps/editor/src/components/slides/SlidesApp.tsx', '--plan', '--markdown',
  ], { cwd: ROOT, env: { ...process.env, GITHUB_ACTIONS: 'true' }, encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /over budget \(warning only\)/);
  assert.doesNotMatch(result.stdout, /::warning/);
  assert.match(result.stderr, /over budget/);
});
