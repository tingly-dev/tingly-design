import assert from 'node:assert/strict';
import test from 'node:test';
import { namedScript, settleLoad } from '../src/useLoaded';

test('a chunk that rejects reports the browser message and the script it names', async () => {
  const url = 'http://localhost:5173/src/sdk/react.tsx';
  const outcome = await settleLoad(Promise.reject(new Error(`Failed to fetch dynamically imported module: ${url}`)), 100);
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.failure.timedOut, false);
  assert.match(outcome.failure.message, /Failed to fetch dynamically imported module/);
  assert.equal(outcome.failure.url, url);
});

test('a chunk that arrives resolves with its module', async () => {
  const outcome = await settleLoad(Promise.resolve({ editor: true }), 100);
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.deepEqual(outcome.module, { editor: true });
});

test('a load that never settles becomes a timeout instead of spinning', async () => {
  const outcome = await settleLoad(new Promise(() => {}), 20);
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.failure.timedOut, true);
  assert.ok(outcome.failure.seconds > 0);
});

test('a load that settles after the timeout is handed over late', async () => {
  let late;
  const seen = new Promise((resolve) => (late = resolve));
  const work = new Promise((resolve) => setTimeout(() => resolve({ editor: true }), 40));
  const outcome = await settleLoad(work, 10, late);
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.failure.timedOut, true);
  assert.deepEqual(await seen, { ok: true, module: { editor: true } });
});

test('namedScript only takes an address on this origin', () => {
  assert.equal(
    namedScript('Failed to fetch dynamically imported module: http://localhost:5173/src/a.tsx', 'http://localhost:5173'),
    'http://localhost:5173/src/a.tsx',
  );
  assert.equal(namedScript('error loading dynamically imported module: https://cdn.example.com/a.js', 'https://app.example.com'), null);
  assert.equal(namedScript('Importing a module script failed.', 'http://localhost:5173'), null);
});
