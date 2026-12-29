import assert from 'node:assert/strict';
import test from 'node:test';
import { attachHost, type EditorHost } from '../src/sdk/runtime';
import { columnPanes, initialPane, paneIds } from '../src/panes';

// the preferences live in localStorage; node has none
const prefs = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => prefs.get(k) ?? null,
  setItem: (k: string, v: string) => void prefs.set(k, v),
  removeItem: (k: string) => void prefs.delete(k),
};

function mount(options: Partial<EditorHost> = {}) {
  return attachHost({ project: 'p', root: {} as HTMLElement, topBar: true, agent: true, git: true, capabilities: { agent: true }, ...options });
}

const KINDS = ['design', 'slides', 'motion', 'docs', 'dashboard', 'design-system'] as const;

test('the conversation is an Agent tab of every kind’s right column when the built-in agent is there', () => {
  prefs.clear();
  for (const kind of KINDS) {
    assert.ok(paneIds(kind).includes('chat'), kind);
    assert.ok(columnPanes(kind).includes('chat'), kind);
  }
  // first in every strip, so a narrow column that scrolls its tabs still shows it
  assert.deepEqual(columnPanes('docs'), ['chat', 'comments']);
  assert.deepEqual(columnPanes('dashboard'), ['chat', 'sources', 'files']);
  assert.deepEqual(columnPanes('design-system'), ['chat']);
});

test('no Agent tab when the host turns the agent off, keeps its own, or the backend has none', (t) => {
  for (const options of [{ agent: false }, { builtinAgent: false }, { capabilities: {} }, { onOpenChat: () => {} }] as Partial<EditorHost>[]) {
    const detach = mount(options);
    for (const kind of KINDS) {
      assert.ok(!paneIds(kind).includes('chat'), `${kind} ${JSON.stringify(options)}`);
      assert.ok(!columnPanes(kind).includes('chat'), kind);
    }
    // review sends remarks to the built-in agent: it goes with it (a host chat keeps it)
    assert.equal(paneIds('design').includes('review'), !!options.onOpenChat);
    detach();
  }
  const detach = mount();
  t.after(detach);
  assert.ok(paneIds('design').includes('chat') && paneIds('design').includes('review'));
});

test('a saved Agent tab opens again only while the agent is there', (t) => {
  prefs.clear();
  prefs.set('dc.pane.docs', 'chat');
  assert.equal(initialPane('docs'), 'chat');
  const detach = mount({ builtinAgent: false });
  t.after(detach);
  assert.equal(initialPane('docs'), 'comments');
});

test('the old left column (dc.chat=1) opens the Agent tab once', () => {
  prefs.clear();
  prefs.set('dc.chat', '1');
  assert.equal(initialPane('slides'), 'chat');
  assert.equal(prefs.get('dc.chat'), '');
  prefs.set('dc.pane.slides', 'inspector');
  assert.equal(initialPane('slides'), 'inspector');
});
