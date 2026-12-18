import assert from 'node:assert/strict';
import test from 'node:test';
import { actionSource, canImportMaterial, canListProjects, canReadEntries, dispatchAction } from '../src/sdk/actions';
import { attachHost, builtinEnabled, showExports, supports, type EditorHost } from '../src/sdk/runtime';

function mount(options: Partial<EditorHost> = {}) {
  const session: EditorHost = { project: 'p', root: {} as HTMLElement, topBar: true, agent: true, git: true, capabilities: {}, ...options };
  return { session, detach: attachHost(session) };
}

test('SPA and legacy Node keep builtins; navigation does not grant listing', (t) => {
  assert.equal(actionSource('chat'), 'builtin');
  assert.equal(actionSource('switchProject'), 'builtin');
  assert.ok(canListProjects() && canReadEntries());
  const { session, detach } = mount({ capabilities: undefined, navigate: () => {} });
  t.after(detach);
  assert.ok(canListProjects() && canReadEntries());
  assert.equal(actionSource('git'), 'builtin');
  assert.equal(actionSource('openFolder'), null);
  session.onOpenProject = () => {};
  assert.equal(canListProjects(), false);
  session.capabilities = { assets: true };
  delete session.onOpenProject;
  assert.equal(canListProjects(), false);
  assert.equal(canReadEntries(), false);
});

test('history, git, write and agent are independent; unknown keys grant nothing', (t) => {
  const { session, detach } = mount({ capabilities: { history: true } });
  t.after(detach);
  assert.equal(actionSource('git'), null);
  session.capabilities = { git: true };
  assert.equal(actionSource('git'), 'builtin');
  assert.ok(!supports('history') && !supports('write'));
  let calls = 0;
  dispatchAction('git', () => { calls++; });
  session.capabilities = JSON.parse('{"chat":true,"git":"true"}');
  assert.equal(actionSource('chat'), null);
  dispatchAction('git', () => { calls++; });
  assert.equal(actionSource('unknown' as never), null);
  assert.equal(calls, 1);
});

test('host pickers need no router; home remains distinct', (t) => {
  const seen: unknown[] = [];
  const { session, detach } = mount({ onOpenProject: ctx => { seen.push(ctx); }, onOpenFolder: ctx => { seen.push(ctx); } });
  t.after(detach);
  assert.equal(actionSource('home'), null);
  dispatchAction('openFolder');
  session.navigate = id => { seen.push(id); };
  dispatchAction('switchProject');
  dispatchAction('home');
  delete session.onOpenProject;
  dispatchAction('switchProject');
  assert.deepEqual(seen, [{ project: 'p', readOnly: true }, { project: 'p', readOnly: true }, null, null]);
});

test('host takes precedence without granting HTTP, errors never retry, feature veto wins', async (t) => {
  const fail = () => assert.fail('unexpected fallback');
  const { session, detach } = mount({ onOpenGit: ctx => assert.equal(ctx.readOnly, true), onOpenChat: fail });
  t.after(detach);
  assert.equal(actionSource('git'), 'host');
  dispatchAction('git', fail);
  assert.ok(!supports('git') && !supports('agent'));
  session.capabilities = { git: true, agent: true, write: true };
  session.onOpenChat = async ctx => { assert.equal(ctx.readOnly, false); throw Error('cancelled'); };
  await assert.rejects(async () => dispatchAction('chat', fail), /cancelled/);
  session.agent = session.git = false;
  assert.ok(!supports('git') && !supports('agent'));
  for (const action of ['git', 'chat'] as const) {
    assert.equal(actionSource(action), null);
    await dispatchAction(action, fail);
  }
});

test('builtins can be omitted without revoking backend access or host actions', (t) => {
  const fail = () => assert.fail('unexpected builtin');
  const { session, detach } = mount({ capabilities: { agent: true, git: true, export: true },
    builtinAgent: false, builtinGit: false, export: false });
  t.after(detach);
  for (const key of ['agent', 'git'] as const) {
    assert.equal(supports(key), true);
    assert.equal(builtinEnabled(key), false);
  }
  for (const action of ['chat', 'git'] as const) {
    assert.equal(actionSource(action), null);
    dispatchAction(action, fail);
  }
  assert.ok(supports('export') && !showExports());
  session.onOpenChat = session.onOpenGit = ({ readOnly }) => assert.ok(readOnly);
  for (const action of ['chat', 'git'] as const) {
    assert.equal(actionSource(action), 'host');
    dispatchAction(action, fail);
  }
  session.builtinGit = true;
  delete session.onOpenGit;
  assert.equal(actionSource('git'), 'builtin');
  assert.equal(builtinEnabled('agent'), false);
  session.capabilities = {};
  session.export = true;
  assert.ok(showExports() && !supports('export'));
  delete session.export;
  assert.ok(showExports() && !supports('export'));
  assert.equal(actionSource('git'), null);
});

test('discovery and file inventory are independent opt-ins', (t) => {
  const { session, detach } = mount({ navigate: () => {}, capabilities: { write: true, assets: true } });
  t.after(detach);
  assert.ok(!canListProjects() && !canReadEntries());
  session.capabilities = { entries: true };
  assert.ok(canReadEntries() && !canListProjects());
  session.capabilities = { projects: true };
  assert.ok(canListProjects() && !canReadEntries());
  delete session.navigate;
  assert.ok(!canListProjects());
});

test('local imports follow their storage requirements, including local PPTX conversion', (t) => {
  const { session, detach } = mount({ capabilities: { upload: true }, export: false });
  t.after(detach);
  assert.ok(!canImportMaterial('slides', 'image'));
  session.capabilities = { write: true, upload: true };
  assert.ok(canImportMaterial('slides', 'drawing') && canImportMaterial('motion', 'drawing'));
  assert.ok(canImportMaterial('design-system', 'font') && canImportMaterial('docs', 'image'));
  assert.ok(!canImportMaterial('design', 'drawing') && !canImportMaterial('docs', 'markdown'));
  assert.ok(!canImportMaterial('slides', 'pptx'));
  session.capabilities.keepUpload = session.capabilities.assetList = true;
  assert.ok(canImportMaterial('design', 'page') && canImportMaterial('docs', 'markdown'));
  assert.ok(!canImportMaterial('dashboard', 'data'));
  session.capabilities.assets = true;
  assert.ok(canImportMaterial('dashboard', 'data') && canImportMaterial('slides', 'pptx'));
  session.capabilities = undefined;
  assert.ok(canImportMaterial('slides', 'pptx'));
});
