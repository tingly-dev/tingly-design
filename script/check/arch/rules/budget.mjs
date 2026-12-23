import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const lines = text => (text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0));

function git(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
  } catch {
    return null;
  }
}

// The commit the change started from; null (so: silent) when there is no main to compare with.
function base() {
  for (const ref of ['origin/main', 'main']) {
    const sha = git(['merge-base', 'HEAD', ref]);
    if (sha) return sha.trim();
  }
  return null;
}

/**
 * Warn-only growth budget (.design/architecture-review-2026-12.md R8). Returns the warnings: a file is named only when
 * this change took it from within its limit to over it, so a file that is already over stays quiet until it moves again.
 * `measure` and `before` are injectable for tests.
 */
export function budgetWarnings(budget, {
  measure = file => (existsSync(file) ? lines(readFileSync(file, 'utf8')) : null),
  before = (sha, file) => { const t = git(['show', `${sha}:${file}`]); return t === null ? null : lines(t); },
  sha = base(),
} = {}) {
  if (!sha) return [];
  const out = [];
  for (const [file, limit] of Object.entries(budget.files)) {
    const now = measure(file);
    if (now === null || now <= limit) continue;
    const was = before(sha, file);
    if (was !== null && was > limit) continue;
    out.push(`[budget] ${file}: ${now} lines, over its limit of ${limit}${was === null ? '' : ` (was ${was})`}. Not a failure: raise the limit in script/check/arch/budget.json with a reason, or keep the growth small.`);
  }
  return out;
}
