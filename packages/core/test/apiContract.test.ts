import { describe, expect, it } from 'vitest';
import { API_ROUTES, backendSupports, authHeaders, bearerToken, projectRoute, withTokenQuery } from '../src';

const enc = encodeURIComponent;

/**
 * The route builders replace hand-written paths in `apps/editor/src/api.ts`. These tests pin the
 * exact string each one produces — path shape, query order and encoding — so a change that would
 * move an endpoint fails here. They are relative paths: the editor's `at()` prepends the base, and
 * its `${SERVER}/…` addresses add only the origin.
 */
describe('API_ROUTES', () => {
  it('addresses every route that does not belong to a project', () => {
    expect(API_ROUTES.health()).toBe('api/health');
    expect(API_ROUTES.resolve('proj')).toBe('api/resolve/proj');
    expect(API_ROUTES.aiConfig()).toBe('api/ai-config');
    expect(API_ROUTES.claudeCommandCheck()).toBe('api/ai-config/claude-command');
    expect(API_ROUTES.claudeEndpointTest()).toBe('api/ai-config/test-claude');
    expect(API_ROUTES.claudeEndpoint()).toBe('api/ai-config/claude');
    expect(API_ROUTES.projects()).toBe('api/projects');
    expect(API_ROUTES.folder('a/b')).toBe('api/folder?path=a%2Fb');
    expect(API_ROUTES.browse('a/b')).toBe('api/browse?path=a%2Fb');
    expect(API_ROUTES.links()).toBe('api/links');
    expect(API_ROUTES.unlink('proj')).toBe('api/links/proj');
    expect(API_ROUTES.folders()).toBe('api/folders');
    expect(API_ROUTES.folderGroup('f1')).toBe('api/folders/f1');
    expect(API_ROUTES.trash()).toBe('api/trash');
    expect(API_ROUTES.trashItem('t1')).toBe('api/trash/t1');
    expect(API_ROUTES.trashRestore('t1')).toBe('api/trash/t1/restore');
    expect(API_ROUTES.archiveImport('a b.zip')).toBe('api/archive?file=a%20b.zip');
    expect(API_ROUTES.renderCapabilities()).toBe('api/render');
    expect(API_ROUTES.pdf()).toBe('api/pdf');
  });

  it('encodes the arguments it takes', () => {
    expect(API_ROUTES.resolve('a b/设计')).toBe('api/resolve/a%20b%2F%E8%AE%BE%E8%AE%A1');
    expect(API_ROUTES.folder('C:\\Users\\a b')).toBe(`api/folder?path=${enc('C:\\Users\\a b')}`);
    expect(API_ROUTES.archiveImport('100% done.zip')).toBe('api/archive?file=100%25%20done.zip');
  });
});

describe('projectRoute', () => {
  const p = 'proj';
  const r = projectRoute(p);
  const path = 'slides/one.html';
  const encodedPath = 'slides%2Fone.html';

  it('addresses the project itself and its settings', () => {
    expect(r.duplicate).toBe('api/projects/proj/duplicate');
    expect(r.base).toBe('api/projects/proj');
    expect(r.imageGen).toBe('api/projects/proj/image-gen');
    expect(r.references).toBe('api/projects/proj/references');
  });

  it('addresses archives and export packages', () => {
    expect(r.archive()).toBe('api/projects/proj/archive');
    expect(r.archive(true)).toBe('api/projects/proj/archive');
    expect(r.archive(false)).toBe('api/projects/proj/archive?journal=0&systems=0');
    expect(r.claudeDesign).toBe('api/projects/proj/claude-design');
    expect(r.exportReport).toBe('api/projects/proj/export-report');
    expect(r.runs).toBe('api/projects/proj/runs');
  });

  it('addresses files and their versions', () => {
    expect(r.files).toBe('api/projects/proj/files');
    expect(r.file(path)).toBe(`api/projects/proj/file?path=${encodedPath}`);
    expect(r.fileRemoval(path, 'h1')).toBe(`api/projects/proj/file?path=${encodedPath}&baseVersion=h1`);
    expect(r.journal).toBe('api/projects/proj/journal');
    expect(r.entries).toBe('api/projects/proj/entries');
    expect(r.entry(path)).toBe(`api/projects/proj/entry?path=${encodedPath}`);
  });

  it('addresses doc tab history', () => {    expect(r.history(path)).toBe(`api/projects/proj/history?path=${encodedPath}`);
    expect(r.historyItem(path, 'v1')).toBe(`api/projects/proj/history/item?path=${encodedPath}&id=v1`);
    expect(r.historyDeleted).toBe('api/projects/proj/history/deleted');
    expect(r.historyDeletedTab(path)).toBe(`api/projects/proj/history/deleted?path=${encodedPath}`);
  });

  it('addresses dashboard data', () => {
    expect(r.query).toBe('api/projects/proj/query');
  });

  it('addresses project-level versions', () => {
    expect(r.versions).toBe('api/projects/proj/versions');
    expect(r.version('v1')).toBe('api/projects/proj/versions/v1');
    expect(r.versionRestore('v1')).toBe('api/projects/proj/versions/v1/restore');
  });

  it('addresses assets, uploads and the files pane', () => {
    expect(r.assets).toBe('api/projects/proj/assets');
    expect(r.upload('a b.png')).toBe('api/projects/proj/assets?name=a%20b.png');
    expect(r.upload('a b.png', 'uploads/x')).toBe('api/projects/proj/assets?name=a%20b.png&dir=uploads%2Fx');
    expect(r.removeAsset('uploads/x.png')).toBe('api/projects/proj/assets?path=uploads%2Fx.png');
    expect(r.uploads(path)).toBe(`api/projects/proj/uploads?path=${encodedPath}`);
  });

  it('addresses design systems', () => {
    expect(r.designSystems).toBe('api/projects/proj/design-systems');
    expect(r.designSystemsCheck).toBe('api/projects/proj/design-systems/check');
    expect(r.designSystemSource('sys one')).toBe('api/projects/proj/design-systems/source?namespace=sys%20one');
    expect(r.designSystem('sys one')).toBe('api/projects/proj/design-systems?namespace=sys%20one');
  });

  it('addresses linked pages', () => {
    expect(r.linkSources).toBe('api/projects/proj/link-sources');
    expect(r.linkPage).toBe('api/projects/proj/link-page');
    expect(r.linkPoster).toBe('api/projects/proj/link-poster');
    expect(r.linkCheck).toBe('api/projects/proj/link-check');
    expect(r.linkRefresh).toBe('api/projects/proj/link-refresh');
    expect(r.linkUndo).toBe('api/projects/proj/link-undo');
    expect(r.linkUnlink).toBe('api/projects/proj/link-unlink');
  });

  it('addresses conversions', () => {
    expect(r.pptxSlides('a b.pptx')).toBe('api/projects/proj/pptx-slides?name=a%20b.pptx');
    expect(r.convertMotion).toBe('api/projects/proj/convert-motion');
    expect(r.convertPage).toBe('api/projects/proj/convert-page');
    expect(r.copyAssets).toBe('api/projects/proj/copy-assets');
  });

  it('addresses rendering and export', () => {
    expect(r.render).toBe('api/projects/proj/render');
    expect(r.rendered('out.mp4')).toBe('api/projects/proj/render/out.mp4');
    expect(r.look('slide one')).toBe('api/projects/proj/look/slide%20one.png');
    expect(r.rawBase).toBe('api/projects/proj/raw/');
    expect(r.raw('a b/c#d.html')).toBe('api/projects/proj/raw/a%20b/c%23d.html');
    expect(r.frameBase(0)).toBe('api/projects/proj/raw/');
    expect(r.frameBase(7)).toBe('api/projects/proj/raw/?v=7');
  });

  it('addresses Claude Code, git and the event stream', () => {
    expect(r.delegate).toBe('api/projects/proj/delegate');
    expect(r.delegateStop('d1')).toBe('api/projects/proj/delegate/d1');
    expect(r.delegateMessage('d1')).toBe('api/projects/proj/delegate/d1/message');
    expect(r.transcript).toBe('api/projects/proj/transcript');
    expect(r.conversation).toBe('api/projects/proj/conversation');
    expect(r.commit).toBe('api/projects/proj/commit');
    expect(r.git).toBe('api/projects/proj/git');
    expect(r.stages).toBe('api/projects/proj/git/stages');
    expect(r.restoreStage).toBe('api/projects/proj/git/restore');
    expect(r.events).toBe('api/projects/proj/events');
  });

  it('encodes the project name once, in every address', () => {
    const odd = projectRoute('a b/设计');
    const prefix = `api/projects/${enc('a b/设计')}`;
    expect(odd.base).toBe(prefix);
    expect(odd.files).toBe(`${prefix}/files`);
    expect(odd.file('x y.html')).toBe(`${prefix}/file?path=x%20y.html`);
    expect(odd.raw('a b/c.html')).toBe(`${prefix}/raw/a%20b/c.html`);
    expect(odd.delegateMessage('a b')).toBe(`${prefix}/delegate/a%20b/message`);
  });
});

/**
 * The optional token (`.design/api-token.md`): one header on requests, one query on the event
 * stream, and nothing at all when no token is given — so a client with none is byte for byte the
 * client that predates the token.
 */
describe('the API token', () => {
  it('sends Authorization: Bearer <token> when there is one, and no header when there is not', () => {
    expect(authHeaders({ token: 's3cret' })).toEqual({ Authorization: 'Bearer s3cret' });
    expect(authHeaders({ token: '  s3cret  ' })).toEqual({ Authorization: 'Bearer s3cret' });
    expect(authHeaders({})).toEqual({});
    expect(authHeaders()).toEqual({});
    expect(authHeaders({ token: '   ' })).toEqual({});
  });

  it('reads the token back from a header, whatever the scheme case, and nothing else', () => {
    expect(bearerToken('Bearer s3cret')).toBe('s3cret');
    expect(bearerToken('bearer   s3cret')).toBe('s3cret');
    expect(bearerToken('  BEARER s3cret  ')).toBe('s3cret');
    expect(bearerToken('Basic s3cret')).toBeNull();
    expect(bearerToken('Bearer')).toBeNull();
    expect(bearerToken('Bearer   ')).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });

  it('adds the token to an event stream address only when there is one', () => {
    const events = projectRoute('proj').events;
    expect(withTokenQuery(events, {})).toBe(events);
    expect(withTokenQuery(events)).toBe(events);
    expect(withTokenQuery(events, { token: 's3cret' })).toBe(`${events}?token=s3cret`);
    expect(withTokenQuery('api/thing?x=1', { token: 'a b' })).toBe('api/thing?x=1&token=a%20b');
  });
});


describe('backend capabilities', () => {
  it('keeps legacy defaults only when the entire object is absent', () => {
    expect(backendSupports(undefined, 'write')).toBe(true);
    expect(backendSupports({}, 'write')).toBe(false);
    expect(backendSupports({ write: false }, 'write')).toBe(false);
    expect(backendSupports({ write: true }, 'write')).toBe(true);
    expect(backendSupports({ write: true }, 'agent')).toBe(false);
  });
});

it('requires explicit project duplication and write, even on legacy servers', () => {
  const allowed = (caps?: Parameters<typeof backendSupports>[0], legacy?: boolean) =>
    backendSupports(caps, 'duplicateProject', legacy);
  expect(allowed()).toBe(false);
  expect(allowed(undefined, true)).toBe(true);
  expect(allowed({ createProject: true, write: true })).toBe(false);
  expect(allowed({ duplicateProject: true })).toBe(false);
  expect(allowed({ duplicateProject: true, write: false }, true)).toBe(false);
  expect(allowed({ write: true, duplicateProject: false }, true)).toBe(false);
  expect(allowed({ write: true }, true)).toBe(false);
  expect(allowed({ write: true, duplicateProject: true }, false)).toBe(true);
});


it('ZIP operations are independent and only imports require write', () => {
  const grants = (caps?: Parameters<typeof backendSupports>[0]) =>
    (['archive', 'archiveFull', 'importArchive', 'export'] as const).map(key => backendSupports(caps, key));
  expect(grants()).toEqual([true, true, true, true]); // legacy Node
  expect(grants({})).toEqual([false, false, false, false]);
  expect(grants({ export: true })).toEqual([false, false, false, true]);
  expect(grants({ archiveFull: true })).toEqual([false, true, false, false]);
  const go = { archive: true, archiveFull: false, importArchive: true, export: false };
  expect(grants(go)).toEqual([true, false, false, false]);
  expect(grants({ ...go, write: false })).toEqual([true, false, false, false]);
  expect(grants({ ...go, write: true })).toEqual([true, false, true, false]);
  expect(grants({ write: true, importArchive: true })).toEqual([false, false, true, false]);
});

it('archive import preserves the old URL and encodes the requested project independently', () => {
  expect(API_ROUTES.archiveImport('a b.zip', 'a&b')).toBe('api/archive?file=a%20b.zip&projectName=a%26b');
});
