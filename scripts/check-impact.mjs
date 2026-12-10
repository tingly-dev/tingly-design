#!/usr/bin/env node
// Validate e2e/impact.json in `pnpm test`: every named suite exists, every suite has a home
// (a rule or a nightly-only reason), every glob matches a tracked file, and the map is well formed.
// A stale map fails here instead of silently skipping a check. See .design/verification-baseline.md.
import { readManifest, readMap, globToRegExp, trackedFiles } from './verify-lib.mjs';
import { resolve } from 'node:path';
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

if (problems.length) {
  console.error(`impact map (e2e/impact.json):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
const rules = map.rules.length;
const covered = named.size;
console.log(`impact map: ${rules} rules, ${covered} suites named, ${nightly.size} nightly-only; ${manifest.suites.size} suites covered`);
