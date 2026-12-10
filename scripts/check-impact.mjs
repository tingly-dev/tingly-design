#!/usr/bin/env node
// Validate e2e/impact.json in `pnpm test`: every named suite exists, every suite has a home
// (a rule or a nightly-only reason), every glob matches a tracked file, and the map is well formed.
// A stale map fails here instead of silently skipping a check. Also pin a renamed selector so a suite
// cannot keep waiting on the old one. See .design/verification-baseline.md.
import { readManifest, readMap, globToRegExp, trackedFiles } from './verify-lib.mjs';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const problems = [];

const manifest = readManifest(ROOT);
const map = readMap(ROOT);
const tracked = trackedFiles(ROOT);
const globMatches = new Map();
const hasTrackedFile = (glob) => {
  if (!globMatches.has(glob)) {
    const re = globToRegExp(glob);
    globMatches.set(glob, tracked.some((file) => re.test(file)));
  }
  return globMatches.get(glob);
};

if (map.version !== 1) problems.push(`version is ${map.version}; expected 1`);
if (!map.budget || !Number.isFinite(map.budget.maxSeconds) || map.budget.maxSeconds <= 0) problems.push('budget.maxSeconds must be a positive number');
if (!map.budget || !Number.isFinite(map.budget.maxImpactSuites) || map.budget.maxImpactSuites <= 0) problems.push('budget.maxImpactSuites must be a positive number');
if (!map.fallback || typeof map.fallback.why !== 'string' || !map.fallback.why.trim()) problems.push('fallback.why must say what happens when no rule matches');
if (!map.fallback || typeof map.fallback.baseline !== 'boolean') problems.push('fallback.baseline must be true or false');
if (!Array.isArray(map.rules) || !map.rules.length) problems.push('rules must be a non-empty array');

const named = new Set();
const nightly = new Map(Object.entries(map.nightlyOnly ?? {}));
for (const [suite, reason] of nightly) {
  if (!manifest.suites.has(suite)) problems.push(`nightlyOnly names "${suite}", which is not in e2e/run.py SUITES`);
  if (typeof reason !== 'string' || !reason.trim()) problems.push(`nightlyOnly.${suite} needs a reason`);
}

for (const [index, rule] of (map.rules ?? []).entries()) {
  const where = `rules[${index}] (${rule.area ?? 'no area'})`;
  if (typeof rule.area !== 'string' || !rule.area.trim()) problems.push(`${where}: area is empty`);
  if (typeof rule.why !== 'string' || !rule.why.trim()) problems.push(`${where}: why is empty`);
  if (typeof rule.baseline !== 'boolean') problems.push(`${where}: baseline must be true or false`);
  if (!Array.isArray(rule.paths) || !rule.paths.length) problems.push(`${where}: paths is empty`);
  if (!Array.isArray(rule.suites)) problems.push(`${where}: suites must be an array`);
  for (const path of rule.paths ?? []) {
    if (typeof path !== 'string' || !path.trim()) { problems.push(`${where}: an empty path`); continue; }
    if (path.startsWith('/') || path.includes('..')) problems.push(`${where}: "${path}" must be a relative path without ".."`);
    if (!hasTrackedFile(path)) problems.push(`${where}: "${path}" matches no tracked file`);
  }
  for (const suite of rule.suites ?? []) {
    if (!manifest.suites.has(suite)) problems.push(`${where}: suite "${suite}" is not in e2e/run.py SUITES`);
    if (nightly.has(suite)) problems.push(`${where}: suite "${suite}" is also marked nightlyOnly`);
    named.add(suite);
  }
  if (rule.suites?.includes('baseline')) problems.push(`${where}: baseline runs only on the nightly checkout; do not list it in a rule`);
}

for (const suite of manifest.suites.keys()) {
  if (!named.has(suite) && !nightly.has(suite)) problems.push(`suite "${suite}" is in e2e/run.py but has no rule and no nightlyOnly reason`);
}
for (const suite of nightly.keys()) {
  if (named.has(suite)) problems.push(`suite "${suite}" is nightlyOnly but also named by a rule`);
}

// A suite waiting on a selector the editor renamed fails only when it runs (Playwright just times out),
// so pin the renames here: the old form must be gone from every suite, and the new one must be in the
// suite named and in the editor source it speaks to. Keep this list short; it is a regression guard.
const RENAMED_SELECTORS = [
  {
    from: '.layers .empty',
    to: '.layers-empty',
    suite: 'e2e/delete.py',
    source: 'apps/editor/src/components/panel/layers/containers.tsx',
    why: 'the canvas layer tree draws its empty state through the shared EmptyState',
  },
];
const suiteSources = new Map(
  tracked.filter((file) => /^e2e\/[a-z0-9_]+\.py$/.test(file)).map((file) => [file, readFileSync(join(ROOT, file), 'utf8')]),
);
for (const { from, to, suite, source, why } of RENAMED_SELECTORS) {
  for (const [file, text] of suiteSources) if (text.includes(from)) problems.push(`${file}: waits on "${from}", renamed to "${to}" (${why})`);
  if (!suiteSources.get(suite)?.includes(to)) problems.push(`${suite}: no "${to}" (${why})`);
  // the source names the class, not the selector: drop the leading dot when looking for it
  if (!readFileSync(join(ROOT, source), 'utf8').includes(to.replace(/^\./, ''))) problems.push(`${source}: no "${to}"; update the renamed-selector guard (${why})`);
}

if (problems.length) {
  console.error(`e2e static checks (impact map, selectors):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
const rules = map.rules.length;
const covered = named.size;
console.log(`impact map: ${rules} rules, ${covered} suites named, ${nightly.size} nightly-only; ${manifest.suites.size} suites covered; ${RENAMED_SELECTORS.length} renamed selector pinned`);
