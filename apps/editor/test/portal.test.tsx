// pnpm --filter @dc/editor test  (runs every test/*.test.ts(x) with tsconfig.base.json, so JSX compiles)
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { projectActions } from '@dc/core';
import {
  ARCHIVE_NOTE_KEYS, NewProjectMenu, ProjectList, ProjectToolbar, ProjectTrash, canCreateProject, createArchiveHelper, previewCompleteness,
} from '../src/sdk/portal';
import { getProjectKindInfo } from '@dc/editor-kit/components/ProjectKinds';

const uuid = '3f2a9c1e-0000-4000-8000-000000000001';
const card = (over: object = {}) => ({ name: uuid, title: '', kind: 'slides', updatedAt: null, count: 2, preview: { kind: 'slides' }, ...over }) as never;

test('a row shows the title, never the generated folder name or its path', () => {
  const html = renderToStaticMarkup(<ProjectList projects={[card(), card({ name: 'b', title: uuid.replace(/1$/, '2') }), card({ name: 'c', title: 'Quarterly' })]} onOpen={() => {}} />);
  assert.ok(!html.includes('>' + uuid) && !html.includes('projects/'));
  assert.match(html, /Untitled/);
  assert.match(html, /Quarterly/);
  assert.match(html, /data-project="c"/);
});

test('the menu exists only for what the bound actions allow, and nothing without them', () => {
  const api = { patchProject: async () => ({ ok: true as const }), duplicateProject: async () => ({ name: 'x' }), trashProject: async () => ({ id: 't' }), trash: async () => [], restoreTrashed: async () => ({ name: 'x' }) };
  const none = projectActions(api, { backendCapabilities: {} });
  assert.ok(!renderToStaticMarkup(<ProjectList projects={[card()]} actions={none} onOpen={() => {}} />).includes('tdp-more'));
  const some = projectActions(api, { backendCapabilities: { write: true, renameProject: true } });
  const html = renderToStaticMarkup(<ProjectList projects={[card()]} actions={some} onOpen={() => {}} />);
  assert.ok(html.includes('tdp-more') && html.includes('Actions for Untitled'));
  // a project outside the managed folder only renames
  assert.ok(!projectActions(api, { backendCapabilities: { write: true, trashProject: true } }).forProject({ name: 'x', path: '~/x' }).remove);
});

test('the copy takes the host name', async () => {
  const seen: unknown[] = [];
  const actions = projectActions({ duplicateProject: async (...a: unknown[]) => (seen.push(a), { name: 'n' }) } as never, { backendCapabilities: { write: true, duplicateProject: true } });
  await actions.forProject({ name: 'src' }).duplicate!('mine');
  await actions.forProject({ name: 'src' }).duplicate!();
  assert.deepEqual(seen, [['src', 'mine'], ['src', undefined]]);
});

test('creating needs both grants; Russian is built in', () => {
  assert.equal(canCreateProject(undefined), false);
  assert.equal(canCreateProject({ write: true }), false);
  assert.equal(renderToStaticMarkup(<NewProjectMenu capabilities={{ createProject: true }} onSelect={() => {}} />), '');
  const html = renderToStaticMarkup(<NewProjectMenu capabilities={{ write: true, createProject: true }} locale="ru" variant="cards" onSelect={() => {}} />);
  assert.equal(html.match(/data-new=/g)?.length, 6);
  assert.match(html, /Новый холст/);
  assert.match(getProjectKindInfo('slides', { locale: 'ru-RU' }).label, /Слайды/);
  assert.match(renderToStaticMarkup(<ProjectTrash items={[]} locale="zh-CN" />), /回收站是空的/);
});

test('archive gates are separate and a missing map opens none', () => {
  const gates = (caps: object | undefined) => createArchiveHelper({} as never, { capabilities: caps }).can;
  assert.deepEqual(gates(undefined), { exportZip: false, exportFull: false, exportClaudeDesign: false, import: false, importClaudeDesign: false });
  assert.deepEqual(gates({ archive: true, importArchive: true, write: true, createProject: true }), { exportZip: true, exportFull: false, exportClaudeDesign: false, import: true, importClaudeDesign: false });
  assert.equal(gates({ archive: true, archiveFull: true, export: true }).exportFull, true);
  assert.equal(gates({ importArchive: true, write: true }).import, false);
  // Claude Design export is its own read (`claudeDesign`), apart from render `export`: the Go server's map
  assert.equal(gates({ archive: true, export: false, claudeDesign: true }).exportClaudeDesign, true);
  assert.equal(gates({ claudeDesign: true }).exportClaudeDesign, true);
  assert.equal(gates({ archive: true, export: true, claudeDesign: false }).exportClaudeDesign, false);
  // a map written before the flag (a Node host's) keeps the old rule
  assert.equal(gates({ archive: true, export: true }).exportClaudeDesign, true);
  assert.equal(gates({ export: true }).exportClaudeDesign, false);
  assert.ok(ARCHIVE_NOTE_KEYS.includes('archiveJournalSkipped'));
});

test('a card is complete when it carries what its kind draws from', () => {
  assert.deepEqual(previewCompleteness({ kind: 'slides', preview: { kind: 'slides' } }), { complete: false, missing: ['cover'] });
  assert.equal(previewCompleteness({ kind: 'slides', preview: { kind: 'slides', cover: { source: '<section/>' } } }).complete, true);
  assert.equal(previewCompleteness({ kind: 'design', preview: { kind: 'design', boards: [{}] } }).complete, false);
  assert.equal(previewCompleteness({ kind: 'design', preview: { kind: 'design', boards: [] } }).complete, true);
  assert.equal(previewCompleteness({ kind: 'motion', preview: { kind: 'motion', formats: [] } }).complete, false);
  assert.equal(previewCompleteness({ kind: 'docs', preview: { kind: 'dashboard' } }).complete, false);
});

test('host entries alone earn a ⋯; chips draw icon and name only', () => {
  const extra = () => [{ id: 'zip', label: 'Download ZIP', onSelect: () => {} }];
  assert.ok(renderToStaticMarkup(<ProjectList projects={[card()]} extraActions={extra} onOpen={() => {}} />).includes('tdp-more'));
  assert.ok(!renderToStaticMarkup(<ProjectList projects={[card()]} extraActions={() => []} onOpen={() => {}} />).includes('tdp-more'));
  const html = renderToStaticMarkup(<NewProjectMenu capabilities={{ write: true, createProject: true }} variant="chips" onSelect={() => {}} />);
  assert.equal(html.match(/tdp-chip"/g)?.length, 6);
  assert.ok(!html.includes('tdp-sub'));
});

test('a PowerPoint the converter refuses is a keyed ArchiveError, nothing is uploaded', async () => {
  let uploaded = 0;
  const helper = createArchiveHelper({ importArchive: async () => (uploaded++, {}) } as never, { capabilities: { importArchive: true, write: true, createProject: true } });
  await assert.rejects(helper.importFile(new File([new Uint8Array([80, 75, 3, 4])], 'x.pptx')), (e: Error & { key?: string }) => e.name === 'ArchiveError' && e.key === 'pptxRefused');
  assert.equal(uploaded, 0);
  const off = createArchiveHelper({} as never, { capabilities: undefined });
  await assert.rejects(off.importFile(new File([], 'x.zip')), (e: Error & { key?: string }) => e.key === 'unavailable');
});

test('a Claude Design package needs the server to say it takes one; saved files are named by title', async () => {
  const gates = (caps: object | undefined) => createArchiveHelper({} as never, { capabilities: caps }).can;
  assert.equal(gates(undefined).importClaudeDesign, false);
  assert.equal(gates({ importArchive: true, write: true, createProject: true }).importClaudeDesign, false);
  assert.equal(gates({ importArchive: true, write: true, createProject: true, importClaudeDesign: true }).importClaudeDesign, true);
  const helper = createArchiveHelper({ archive: async () => new Blob(['x']) } as never, { capabilities: { archive: true, archiveFull: true } });
  assert.equal((await helper.exportZip('3f2a', { title: 'Q3: plan/2026' })).filename, 'Q3- plan-2026-files.zip');
  assert.equal((await helper.exportZip('3f2a', { title: 'Q3', full: true })).filename, 'Q3.zip');
  assert.equal((await helper.exportZip('3f2a', { filename: 'mine.ZIP' })).filename, 'mine.ZIP');
  assert.equal((await helper.exportZip('3f2a')).filename, '3f2a-files.zip');
});

const toolbar = (over: object = {}) => (
  <ProjectToolbar tab="slides" onTab={() => {}} counts={{ all: 5, slides: 2 }} query="" onQuery={() => {}} sort="recent" onSort={() => {}} view="list" onView={() => {}} {...over} />
);

test('the toolbar draws the tabs with counts, the sort orders and the view switch, and keeps the hooks e2e and hosts select by', () => {
  const html = renderToStaticMarkup(toolbar());
  assert.equal(html.match(/role="tab"/g)?.length, 7);
  assert.match(html, /aria-selected="true" data-tab="slides">Slides<span class="n">2<\/span>/);
  assert.match(html, /data-tab="motion">Motion<span class="n">0<\/span>/);
  assert.equal(html.match(/<option /g)?.length, 4);
  assert.equal(html.match(/data-view=/g)?.length, 2);
  assert.match(html, /data-view="list" aria-pressed="true"/);
  assert.ok(html.includes('<kbd>/</kbd>'));
  // optional parts are absent unless the host gives them
  assert.ok(!html.includes('data-trash-open') && !html.includes('data-toolbar-new'));
});

test('the toolbar shows the trash button only with a count and a handler, the new button only with a handler, and speaks the host language', () => {
  assert.ok(!renderToStaticMarkup(toolbar({ trashCount: 0, onOpenTrash: () => {} })).includes('data-trash-open'));
  assert.ok(!renderToStaticMarkup(toolbar({ trashCount: 3 })).includes('data-trash-open'));
  const html = renderToStaticMarkup(toolbar({ trashCount: 3, onOpenTrash: () => {}, onNew: () => {}, locale: 'zh-CN', kinds: ['slides', 'docs'] }));
  assert.match(html, /data-trash-open[^>]*>.*最近删除<span class="n">3<\/span>/);
  assert.ok(html.includes('data-toolbar-new'));
  assert.equal(html.match(/role="tab"/g)?.length, 3);
  assert.match(html, /按类型筛选/);
  assert.match(renderToStaticMarkup(toolbar({ labels: { sortLabel: 'Order by' } })), /aria-label="Order by"/);
  assert.match(renderToStaticMarkup(toolbar({ tokens: { text: '#111' }, className: 'host' })), /class="tdp tdp-toolbar host" style="--tdp-text:#111"/);
});

test("the size roles are Tingly Box's names, with its values as defaults and the old radius for rows", async () => {
  const { PORTAL_CSS } = await import('../../../packages/portal/src/blocks/portalShared');
  assert.match(renderToStaticMarkup(<ProjectList projects={[card()]} onOpen={() => {}} tokens={{ 'radius-card': '12px', 'font-size-sm': '0.75rem', 'motion-fast': '120ms' }} />),
    /--tdp-radius-card:12px;--tdp-font-size-sm:0.75rem;--tdp-motion-fast:120ms/);
  assert.ok(PORTAL_CSS.includes('var(--tdp-radius-row,var(--tdp-radius,8px))'));
  assert.ok(PORTAL_CSS.includes('.tdp-grid .tdp-item{flex-direction:column;border:1px solid var(--tdp-line,#e3e6ea);border-radius:var(--tdp-radius-card,12px)'));
  assert.ok(PORTAL_CSS.includes('var(--tdp-motion-fast,120ms) var(--tdp-ease,cubic-bezier(.2,0,0,1))'));
  // nothing off Tingly Box's scale is written as a literal any more
  assert.ok(!/font-size:1[0-9]px|border-radius:[0-9]+px|\.[0-9]+s /.test(PORTAL_CSS));
});
