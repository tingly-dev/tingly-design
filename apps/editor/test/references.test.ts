import assert from 'node:assert/strict';
import test from 'node:test';
import { attachHost } from '../src/sdk/runtime';
import { serverErrorText, wordError } from '../src/serverError';

// api.ts reads the page's address as it loads; node has none
(globalThis as { location?: unknown }).location ??= { origin: 'http://localhost', pathname: '/', search: '', href: 'http://localhost/' };
const { canCallApi } = await import('../src/api');

const tr = (key: string, params?: Record<string, unknown>) => `${key}${params ? JSON.stringify(params) : ''}`;

test('a bare code from the server is said in the editor’s words, with the values it sent', () => {
  // Go: no words, a code and its values
  assert.equal(serverErrorText({ error: 'noProject', code: 'noProject', params: { name: 'deck' } }, 'noProject', tr), 'errors.noProject{"name":"deck"}');
  assert.equal(serverErrorText({ error: 'refSelf', code: 'refSelf' }, 'refSelf', tr), 'errors.refSelf{}');
  // words that need a value the server left out, or a code the editor does not know: said generically, never bare
  assert.equal(serverErrorText({ error: 'notFound', code: 'notFound' }, 'notFound', tr), 'errors.serverCode{"code":"notFound"}');
  assert.equal(serverErrorText({ error: 'zzz', code: 'zzz' }, 'zzz', tr), 'errors.serverCode{"code":"zzz"}');
  // Node already answered in words; anything without a code stays as it was
  assert.equal(serverErrorText({ error: 'No project named deck', code: 'noProject' }, 'No project named deck', tr), 'No project named deck');
  assert.equal(serverErrorText({ error: 'boom' }, 'boom', tr), 'boom');
  assert.equal(serverErrorText(undefined, 'Not Found', tr), 'Not Found');
  const e = Object.assign(new Error('refSelf'), { status: 400, body: { error: 'refSelf', code: 'refSelf' } });
  assert.equal((wordError(e, tr) as Error).message, 'errors.refSelf{}');
  const plain = new Error('plain');
  assert.equal(wordError(plain, tr), plain);
});

test('references are offered only by a backend that saves them', (t) => {
  const mount = (capabilities: Record<string, boolean> | undefined) =>
    attachHost({ project: 'p', root: {} as HTMLElement, topBar: true, agent: true, git: true, capabilities });
  // a Go backend before references, then with them
  let detach = mount({ agent: true, write: true });
  assert.equal(canCallApi('setReferences'), false);
  assert.equal(canCallApi('references'), true);
  detach();
  detach = mount({ agent: true, write: true, references: true });
  assert.equal(canCallApi('setReferences'), true);
  detach();
  // no agent, no references
  detach = mount({ write: true, references: true });
  assert.equal(canCallApi('setReferences'), false);
  detach();
  // a legacy backend (Node, no list) keeps them
  detach = mount(undefined);
  t.after(detach);
  assert.equal(canCallApi('setReferences'), true);
});
