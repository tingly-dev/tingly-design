import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paths } from '../graph.mjs';

test('cycles terminate and a lazy edge does not mask an eager path to the same module', () => {
  const edge = (resolved, dynamic = false, dependencyTypes = []) => ({ resolved, dynamic, dependencyTypes });
  const edges = new Map([
    ['entry', [edge('target', true), edge('bridge'), edge('types', false, ['type-only'])]],
    ['bridge', [edge('entry'), edge('target')]],
  ]);
  assert.deepEqual(paths(edges, 'entry').get('target'), ['entry', 'bridge', 'target']);
  assert.deepEqual(paths(edges, 'entry', true).get('target'), ['entry', 'target']);
  assert.equal(paths(edges, 'entry', true).has('types'), false);
});
