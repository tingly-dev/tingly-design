import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { createStore } from 'zustand/vanilla';
import { SETTLE, selfCheckWatcher, type WatchedState } from '../src/components/selfCheckWatch';

type S = WatchedState;
const idle: S = { kind: 'slides', project: 'p', files: {}, delegates: [] };

function setup(over: Partial<S> = {}) {
  const store = createStore<S>(() => ({ ...idle, ...over }));
  const seen = { checks: 0, resets: 0 };
  let hold: (() => void) | null = null;
  const watch = selfCheckWatcher(store, {
    kind: 'slides',
    check: () => {
      seen.checks++;
      return hold ? new Promise<void>((r) => (hold = r)) : Promise.resolve();
    },
    reset: () => void seen.resets++,
  });
  return { store, seen, watch, block: () => (hold = () => {}), release: () => hold?.() };
}

const flush = () => new Promise<void>((r) => setImmediate(r));

test('waits for the files to stay still while a run works, then looks once', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const { store, seen, watch } = setup();
  const stop = watch();
  store.setState({ delegates: [{ id: 'a', state: 'start' }] });
  assert.equal(seen.resets, 1, 'a new run forgets what was looked at');
  store.setState({ files: { x: 1 } });
  mock.timers.tick(SETTLE - 1);
  store.setState({ files: { x: 2 } });
  mock.timers.tick(SETTLE - 1);
  assert.equal(seen.checks, 0, 'each change restarts the wait');
  mock.timers.tick(1);
  await flush();
  assert.equal(seen.checks, 1);
  stop();
});

test('looks once more as the run ends; nothing without a run', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const { store, seen, watch } = setup();
  const stop = watch();
  store.setState({ files: { x: 1 } });
  mock.timers.tick(SETTLE);
  assert.equal(seen.checks, 0, 'a person typing is not a run');
  store.setState({ delegates: [{ id: 'a', state: 'progress' }] });
  mock.timers.tick(SETTLE);
  await flush();
  store.setState({ delegates: [{ id: 'a', state: 'done' }] });
  mock.timers.tick(SETTLE);
  await flush();
  assert.equal(seen.checks, 2);
  stop();
});

test('a look asked for during a look runs once after it', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const { store, seen, watch, block, release } = setup({ delegates: [{ id: 'a', state: 'progress' }] });
  const stop = watch();
  block();
  store.setState({ files: { x: 1 } });
  mock.timers.tick(SETTLE);
  await flush();
  assert.equal(seen.checks, 1);
  store.setState({ files: { x: 2 } });
  mock.timers.tick(SETTLE);
  await flush();
  assert.equal(seen.checks, 1, 'busy: remembered, not run');
  release();
  await flush();
  mock.timers.tick(SETTLE);
  await flush();
  assert.equal(seen.checks, 2);
  stop();
});

test('another kind or no project is never looked at; stop forgets and cancels', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const { store, seen, watch } = setup({ kind: 'motion', delegates: [{ id: 'a', state: 'start' }] });
  const stop = watch();
  store.setState({ files: { x: 1 } });
  mock.timers.tick(SETTLE);
  await flush();
  assert.equal(seen.checks, 0);
  store.setState({ kind: 'slides', files: { x: 2 } });
  stop();
  assert.equal(seen.resets, 2, 'the new run, then the stop');
  mock.timers.tick(SETTLE);
  await flush();
  assert.equal(seen.checks, 0, 'the pending look was cancelled');
});
