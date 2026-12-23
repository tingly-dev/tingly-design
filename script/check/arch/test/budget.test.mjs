import { test } from 'node:test';
import assert from 'node:assert/strict';
import { budgetWarnings } from '../rules/budget.mjs';

const budget = { files: { 'a.ts': 100 } };
const run = (now, was, sha = 'abc') => budgetWarnings(budget, { measure: () => now, before: () => was, sha });

test('a file inside its limit is quiet', () => assert.deepEqual(run(90, 80), []));
test('crossing the limit warns once, with both sizes', () => {
  const [w] = run(120, 95);
  assert.match(w, /a\.ts: 120 lines, over its limit of 100 \(was 95\)/);
});
test('a file already over its limit stays quiet', () => assert.deepEqual(run(130, 120), []));
test('a new file over the limit warns', () => assert.equal(run(120, null).length, 1));
test('a missing file or no base to compare with is quiet', () => {
  assert.deepEqual(run(null, 10), []);
  assert.deepEqual(run(500, 10, null), []);
});
