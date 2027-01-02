/**
 * The server's routes, with no side effects beyond registering them: the CLI and
 * the server entry both start it through serve.ts (`startServer`).
 */
import { Hono } from 'hono';
import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { PROJECT_KINDS, bearerToken, cleanPointerRequest, type Actor, type ProjectKind, validSize, SIZE_RANGE, takesSize, INDEX_FILE, cleanGroup, retitle, lookOf, templateOf } from '@dc/core';
import { HttpError, LINKS_ON, folderGroups, openFolderGroup, closeFolderGroup, readRefs, writeRefs, createProject, createProjectIn, inspectFolder, browseFolder, showPath, linkFolder, unlinkProject, isProjectName, kindOf, listProjects, readGroups, resolveKey, setGroup, projectDir, readOne, readProject, removeFile, safeRel, withLock, writeAtomic } from './store';
import { duplicateProject } from './duplicate';
import { listTrash, purgeTrash, restoreTrash, trashProject } from './trash';
import { lineDiffSummary, publish, record } from './hub';
import { commitFolder, initRepo, repoOf } from './git';
import { MAX_ARCHIVE_INPUT, PptxImportError, describePptx, packClaudeDesign, packProject, unpackProject } from './archive';
import { logError, logInfo, logWarn } from './log';
import { aiResolved } from './aiconfig';
import { DC_LANG, langOf, trOf } from './i18n';
import { handleMcp } from './mcp';
import { BASE_PATH, BUNDLED, EDITOR_DIST, FRAME_ANCESTORS, PROJECTS_DIR, PROTOCOL, SANDBOX_DIST, SDK_DIST, VERSION, fromRoot } from './layout';
import { CONFIG } from './config';
import { experimentalOn } from './experimental';
import { scoreBank, scorePack, ScoreBankMissing } from './scoreRender';
import { findScoreBank } from './scoreBank';
import { registerDesignSystems } from './routes/designSystems';
import { registerLinkPage } from './routes/linkPage';
import { registerPptxSlides } from './routes/pptxSlides';
import { registerDeckMotion } from './routes/deckMotion';
import { registerConvertPage } from './routes/convertPage';
import { registerAssets } from './routes/assets';
import { registerDashboards } from './routes/dashboards';
import { registerRuns } from './routes/runs';
import { registerAi } from './routes/ai';
import { registerDelegate } from './routes/delegate';
import { registerPng } from './routes/png';
import { registerExport } from './routes/export';
import { registerHistory } from './routes/history';
import { registerGit } from './routes/git';
import { registerVersions } from './routes/versions';
import { registerMotion } from './routes/motion';
import { registerContent } from './routes/content';
import { fileDocGuard, registerMarkdownFiles } from './routes/markdownFile';
import { afterDsChange, claudeCliReady } from './routes/shared';

const ACTORS: Actor[] = ['human', 'jquery', 'claude', 'external', 'undo'];
/** The editor window a save came from (`x-dc-client`), passed on with its file event. */
const clientOf = (h: string | undefined): string | undefined => (h && /^[\w-]{1,40}$/.test(h) ? h : undefined);
/** `editor.theme`: the editor's default look, a mode name (light, dark, claude, ds, system), inline JSON, or a .json file */
const DC_THEME: unknown = await (async () => {
  const v = CONFIG.editor.theme;
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !v.trim().endsWith('.json')) return typeof v === 'string' ? v.trim() : v;
  try {
    return JSON.parse(await readFile(v.trim(), 'utf8'));
  } catch (e) {
    logWarn('theme.unreadable', { file: v, error: (e as Error).message });
    return null;
  }
})();

/** Every route the editor and a host use; `startServer` (serve.ts) puts it on a port. */
export const app = new Hono();

// `server.frameAncestors`: refuse framers the host did not name; unset, the header is left off
if (FRAME_ANCESTORS) {
  app.use('*', async (c, next) => {
    c.header('Content-Security-Policy', `frame-ancestors ${FRAME_ANCESTORS}`);
    await next();
  });
}

app.onError((err, c) => {
  if (err instanceof PptxImportError) return c.json({ error: trOf(c)(`errors.${err.key}`, err.params), code: err.key, diagnostics: err.diagnostics.map(d => ({ ...d, message: describePptx(d, trOf(c)) })) }, err.status as 400);
  if (err instanceof HttpError) return c.json({ error: trOf(c)(`errors.${err.key}`, err.params), code: err.key }, err.status as 400);
  logError('request.failed', { method: c.req.method, path: c.req.path, error: err.message });
  return c.json({ error: err.message }, 500);
});

/** Constant-time comparison, so a token cannot be guessed a character at a time from response timing. */
function tokenMatches(expected: string, given: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * DC_API_TOKEN: when a deployment sets one, every API request must carry it, as
 * `Authorization: Bearer <token>` (`bearerToken`) or — for the project event stream, which
 * `EventSource` opens without headers — as `?token=`. Unset, every route answers exactly as it did
 * before. A missing or wrong token is HTTP 401 with the stable `unauthorized` code.
 *
 * Two GET addresses stay open because the browser loads them without being able to add a header: a
 * project's raw assets (`/raw/*`: `<img>`, fonts, sandboxed frames) and the files pane's preview
 * (`/entry`). `/sandbox/*` is static and open as before. Read per request so a test can turn the
 * token on and off on one running server.
 */
app.use('*', async (c, next) => {
  const expected = process.env.DC_API_TOKEN?.trim();
  if (!expected) return next();
  const path = c.req.path;
  if (path !== '/mcp' && !path.startsWith('/api/')) return next();
  if (c.req.method === 'GET' && /^\/api\/projects\/[^/]+\/(raw|entry)(\/|$)/.test(path)) return next();
  const given = bearerToken(c.req.header('authorization')) ?? (path.endsWith('/events') ? (c.req.query('token') || null) : null);
  if (!given || !tokenMatches(expected, given)) throw new HttpError(401, 'unauthorized');
  return next();
});

// a Markdown file opened on its own answers only what stays inside the file (routes/markdownFile.ts)
app.use('/api/projects/:p/*', fileDocGuard);

/** The sound bank (and its optional packs) for soundtrack scores, while scores are switched on (the editor renders them in the browser). */
app.get('/api/score-bank', async (c) => {
  if (!experimentalOn.score()) return c.notFound();
  // `?pack=piano`: a smaller extra bank, fetched only for a score that plays it
  const pack = c.req.query('pack');
  if (pack != null && pack !== 'piano') return c.notFound();
  // the bundle carries the bank only when built with --with-score-bank (scoreBank.ts): say where it comes from instead of failing
  let bytes: ArrayBuffer;
  try {
    bytes = pack ? scorePack('piano') : scoreBank();
  } catch (e) {
    if (e instanceof ScoreBankMissing) throw new HttpError(404, 'scoreBankMissing');
    throw e;
  }
  return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=86400' } });
});

app.get('/api/health', async (c) => {
  return c.json({
    ok: true,
    // Keep legacy Node extras enabled: a partial backendCapabilities would disable them.
    duplicateProject: true,
    imageGen: aiResolved().image.active,
    experimental: { score: experimentalOn.score() },
    // add-ons that ship apart from this package (.design/optional-features.md); reported while their feature is on
    ...(experimentalOn.score() ? { addons: { scoreBank: findScoreBank() ? 'ready' : 'missing' } } : {}),
    claudeCli: claudeCliReady(),
    projectsDir: fromRoot(PROJECTS_DIR),
    projectsPath: showPath(PROJECTS_DIR),
    links: LINKS_ON,
    theme: DC_THEME,
    lang: DC_LANG,
    version: VERSION,
    protocol: PROTOCOL,
    basePath: BASE_PATH,
  });
});

// Do not redirect legacy linked names: duplication accepts managed sources only.
app.post('/api/projects/:p/duplicate', async (c) => {
  const name = await duplicateProject(c.req.param('p'), await c.req.text(), trOf(c));
  return c.json({ name });
});

/** A request that names a project by a name an earlier version gave it goes to the project's current name, so the hub, the journal and the runs only ever see one key. */
app.use('/api/projects/:p/*', async (c, next) => {
  const p = c.req.param('p');
  const key = resolveKey(p);
  if (key === p) return next();
  const url = new URL(c.req.url);
  url.pathname = url.pathname.replace(/(\/api\/projects\/)[^/]+/, `$1${key}`);
  return c.redirect(url.toString(), 308);
});

app.get('/api/projects', async (c) => c.json(await listProjects()));

/** The name a project answers to now, for an address that carries one an older version gave it. */
app.get('/api/resolve/:p', (c) => c.json({ name: resolveKey(c.req.param('p')) }));

/** What a new project's starter takes (a size, a look, a template), checked against its kind; `kind` of anything unknown is a canvas. */
function startOptions(kind: string | undefined, size: unknown, look: unknown, template: unknown): { kind: ProjectKind; opts: { size?: [number, number]; look?: string; template?: string } } {
  if (size !== undefined && !validSize(size)) throw new HttpError(400, 'badSize', { ...SIZE_RANGE });
  if (look !== undefined && kind !== 'design-system') throw new HttpError(400, 'lookOnlyDs');
  if (look !== undefined && !lookOf(String(look))) throw new HttpError(400, 'badLook', { look: String(look) });
  if (template !== undefined && (typeof template !== 'string' || !template.trim())) throw new HttpError(400, 'badTemplate', { template: String(template) });
  const k: ProjectKind = PROJECT_KINDS.find((x) => x === kind) ?? 'design';
  if (size !== undefined && !takesSize(k)) throw new HttpError(400, 'sizeNotForKind', { kind: k });
  // a template is checked here too, before a sub-project's folder is linked, so a bad one leaves nothing
  if (template) {
    const tpl = templateOf(String(template));
    if (!tpl) throw new HttpError(400, 'badTemplate', { template: String(template) });
    if (tpl.kind !== k) throw new HttpError(400, 'templateKind', { template: String(template) });
  }
  return { kind: k, opts: { ...(size !== undefined ? { size: validSize(size)! } : {}), ...(look ? { look: String(look) } : {}), ...(template ? { template: String(template) } : {}) } };
}

/** A new project: `name` is a folder in the projects folder, or `path` is a missing or empty folder anywhere, linked under a name of its own. */
app.post('/api/projects', async (c) => {
  const body = await c.req.json<{ name?: string; path?: string; title?: string; kind?: string; size?: unknown; look?: string; template?: string; git?: boolean }>();
  const { title } = body;
  if (body.path === undefined && !isProjectName(body.name ?? '')) throw new HttpError(400, 'badProjectName');
  const { kind, opts } = startOptions(body.kind, body.size, body.look, body.template);
  const name = body.path !== undefined ? await linkFolder(String(body.path), true) : body.name!;
  await createProject(name, title || name, kind, langOf(c), opts).catch(async (e) => {
    if (body.path !== undefined) await unlinkProject(name).catch(() => {});
    throw e;
  });
  // a repository of its own from the start, when asked and the folder is not already in one
  const dir = projectDir(name);
  if (body.git && !(await repoOf(dir))) {
    try {
      await initRepo(dir);
      await commitFolder(dir, `design(${name}): start`);
      logInfo('git.init', { project: name, dir });
    } catch (e) {
      logWarn('git.init.failed', { project: name, error: (e as Error).message });
      return c.json({ ok: true, name, gitError: (e as Error).message });
    }
  }
  return c.json({ ok: true, name });
});

/**
 * A new project in a folder inside this project's folder: `name` is the folder, `kind` is required. Claude Code
 * makes one through `scripts/new-project.mjs`; it comes back with the folder to edit.
 */
app.post('/api/projects/:p/new-project', async (c) => {
  const p = c.req.param('p');
  const body = await c.req.json<{ name?: string; title?: string; kind?: string; size?: unknown; look?: string; template?: string }>();
  if (!PROJECT_KINDS.some((k) => k === body.kind)) throw new HttpError(400, 'badKind', { kind: String(body.kind ?? '') });
  const { kind, opts } = startOptions(body.kind, body.size, body.look, body.template);
  const made = await createProjectIn(p, String(body.name ?? ''), body.title?.trim() || String(body.name), kind, langOf(c), opts);
  logInfo('project.created.in', { project: p, created: made.name, kind });
  return c.json({ ok: true, name: made.name, folder: fromRoot(made.dir) });
});

/** What is at a folder anywhere on disk, for the launcher to say before it opens or creates there. */
app.get('/api/folder', async (c) => {
  if (!LINKS_ON) throw new HttpError(403, 'linksOff');
  return c.json(await inspectFolder(c.req.query('path') ?? ''));
});

/** The folders inside a folder, for the launcher's folder picker. */
app.get('/api/browse', async (c) => {
  if (!LINKS_ON) throw new HttpError(403, 'linksOff');
  return c.json(await browseFolder(c.req.query('path') ?? ''));
});

/** Open a project folder that lives anywhere: it joins the launcher under a name, which comes back. */
app.post('/api/links', async (c) => {
  const { path } = await c.req.json<{ path?: unknown }>();
  const name = await linkFolder(String(path ?? ''));
  logInfo('project.linked', { project: name, dir: projectDir(name) });
  return c.json({ name });
});

/** The folders opened as groups, with the projects each holds now (.design/folder-groups.md). */
app.get('/api/folders', (c) => c.json({ folders: folderGroups() }));

/** Open a folder of projects as a group; it joins the launcher with its projects. */
app.post('/api/folders', async (c) => {
  const { path } = await c.req.json<{ path?: unknown }>();
  const group = await openFolderGroup(String(path ?? ''));
  logInfo('folder.opened', { id: group.id, members: group.members.length });
  return c.json(group);
});

/** Take an opened folder off the launcher; the folder and its projects stay as they are. */
app.delete('/api/folders/:id', async (c) => {
  await closeFolderGroup(c.req.param('id'));
  return c.json({ ok: true });
});

/** The projects and folders a project may consult, as Claude Code is told them with each request. */
app.get('/api/projects/:p/references', (c) => c.json({ references: readRefs(c.req.param('p')) }));

app.put('/api/projects/:p/references', async (c) => {
  const { paths } = await c.req.json<{ paths?: unknown }>();
  if (!Array.isArray(paths)) throw new HttpError(400, 'badFolderPath', { path: '' });
  return c.json({ references: await writeRefs(c.req.param('p'), paths) });
});

/** A whole project as one .zip (.design/project-archive.md): its files, and unless told otherwise its change log and the design systems it installed. */
app.get('/api/projects/:p/archive', async (c) => {
  const p = c.req.param('p');
  const off = (k: string) => c.req.query(k) === '0';
  const { bytes, file, files, systems } = await packProject(p, { journal: !off('journal'), systems: !off('systems') });
  logInfo('archive.export', { project: p, files, systems, bytes: bytes.length });
  return c.body(bytes as Uint8Array<ArrayBuffer>, 200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${file}"`, 'cache-control': 'no-store' });
});

/** The project in Claude's own format (.design/claude-design-format.md): the original type's layout as one .zip. */
app.get('/api/projects/:p/claude-design', async (c) => {
  const p = c.req.param('p');
  const { bytes, file, files, notes } = await packClaudeDesign(p);
  logInfo('claudeDesign.export', { project: p, files, notes: notes.map((n) => n.key), bytes: bytes.length });
  return c.body(bytes as Uint8Array<ArrayBuffer>, 200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${file}"`, 'x-dc-notes': encodeURIComponent(JSON.stringify(notes)), 'access-control-expose-headers': 'x-dc-notes', 'cache-control': 'no-store' });
});

/** A project from a .zip made by the route above (or a project folder zipped by hand), a Claude Design package or a Claude Docs Markdown export; its name comes back. */
app.post('/api/archive', async (c) => {
  // Bound ingress before materializing the body, including chunked uploads. Existing project
  // archives retain their 1 GB allowance; the converter enforces PPTX's tighter own budget.
  const declared = Number(c.req.header('content-length'));
  if (declared > MAX_ARCHIVE_INPUT) throw new HttpError(413, 'archiveInputTooBig');
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = c.req.raw.body?.getReader();
  if (reader) {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > MAX_ARCHIVE_INPUT) { await reader.cancel(); throw new HttpError(413, 'archiveInputTooBig'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  if (!bytes.length) throw new HttpError(400, 'emptyFile');
  const from = c.req.query('file') ?? 'project';
  const done = await unpackProject(bytes, from);
  logInfo('archive.import', { file: from, project: done.name, systems: done.systems, claudeDesign: done.claudeDesign, notes: done.notes.map((n) => n.key), bytes: bytes.length });
  return c.json(done);
});

/** Take a linked project off the launcher; its folder stays as it is. */
app.delete('/api/links/:p', async (c) => {
  await unlinkProject(c.req.param('p'));
  return c.json({ ok: true });
});

/** Delete a project: its folder moves to the trash, where Restore brings it back whole. */
app.delete('/api/projects/:p', async (c) => c.json(await trashProject(c.req.param('p'))));
app.get('/api/trash', async (c) => c.json(await listTrash()));
app.post('/api/trash/:id/restore', async (c) => c.json(await restoreTrash(c.req.param('id'))));
app.delete('/api/trash/:id', async (c) => {
  await purgeTrash(c.req.param('id'));
  return c.json({ ok: true });
});
app.delete('/api/trash', async (c) => {
  await purgeTrash();
  return c.json({ ok: true });
});

/** Rename a project's title and/or file it under a launcher group ('' takes it out of its group). The folder name stays. */
app.patch('/api/projects/:p', async (c) => {
  const p = c.req.param('p');
  const body = await c.req.json<{ title?: unknown; group?: unknown }>();
  const kind = await kindOf(projectDir(p));
  if (!kind) throw new HttpError(404, 'noProject', { name: p });
  if (body.title !== undefined) {
    const title = typeof body.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : '';
    if (!title) throw new HttpError(400, 'emptyTitle');
    await withLock(p, async () => {
      const rel = INDEX_FILE[kind];
      const cur = await readOne(p, rel);
      const content = retitle(cur?.content, title);
      if (content === undefined) throw new HttpError(400, 'badIndex', { file: rel });
      if (cur?.content === content) return;
      const version = await writeAtomic(p, rel, content);
      publish(p, { type: 'file', path: rel, content, version, actor: 'human' });
      await record(p, { actor: 'human', file: rel, summary: lineDiffSummary(cur?.content, content).slice(0, 400), version });
    });
  }
  if (body.group !== undefined) await setGroup(p, cleanGroup(body.group));
  return c.json({ ok: true, groups: await readGroups() });
});

app.get('/api/projects/:p/files', async (c) => {
  const p = c.req.param('p');
  // a system made before its generated files existed (or changed while no server ran) gets them when it is opened
  await afterDsChange(p, 'human');
  return c.json({ files: await readProject(p) });
});

app.put('/api/projects/:p/file', async (c) => {
  const p = c.req.param('p');
  const rel = safeRel(c.req.query('path') ?? '');
  const body = await c.req.json<{
    content: string;
    baseVersion: string | null;
    actor?: Actor;
    summary?: string;
    prompt?: string;
  }>();
  if (typeof body.content !== 'string') throw new HttpError(400, 'contentMissing');
  const actor = ACTORS.includes(body.actor as Actor) ? (body.actor as Actor) : 'human';
  return withLock(p, async () => {
    const cur = await readOne(p, rel);
    if ((cur?.version ?? null) !== body.baseVersion) {
      return c.json({ error: 'conflict', current: cur }, 409);
    }
    if (cur && cur.content === body.content) return c.json({ version: cur.version, unchanged: true });
    const version = await writeAtomic(p, rel, body.content);
    const by = clientOf(c.req.header('x-dc-client'));
    publish(p, { type: 'file', path: rel, content: body.content, version, actor, ...(by ? { by } : {}) });
    await record(p, {
      actor,
      file: rel,
      summary: (body.summary || lineDiffSummary(cur?.content, body.content)).slice(0, 400),
      prompt: body.prompt?.slice(0, 400),
      version,
    });
    await afterDsChange(p, actor, rel);
    return c.json({ version });
  });
});

/**
 * A participant says where it is working before (or without) writing there: another agent, a script, later a guest.
 * Every open editor of the project shows its pointer (`.design/live-pointers.md`); `file: null` takes it away.
 */
app.post('/api/projects/:p/pointer', async (c) => {
  const p = c.req.param('p');
  const req = cleanPointerRequest(await c.req.json().catch(() => null));
  if (!req) throw new HttpError(400, 'badParticipant');
  if (!(await kindOf(projectDir(p)))) throw new HttpError(404, 'noProject', { name: p });
  const target = req.target && req.target.file ? { ...req.target, file: safeRel(req.target.file) } : req.target;
  publish(p, { type: 'pointer', participant: req.participant, target, ...(req.mode === 'read' ? { mode: 'read' as const, ...(req.what ? { what: req.what } : {}) } : {}) });
  return c.json({ ok: true });
});

app.delete('/api/projects/:p/file', async (c) => {
  const p = c.req.param('p');
  const rel = safeRel(c.req.query('path') ?? '');
  const base = c.req.query('baseVersion') ?? null;
  return withLock(p, async () => {
    const cur = await readOne(p, rel);
    if (!cur) return c.json({ ok: true });
    if (cur.version !== base) return c.json({ error: 'conflict', current: cur }, 409);
    await removeFile(p, rel);
    publish(p, { type: 'delete', path: rel, actor: 'human' });
    await record(p, { actor: 'human', file: rel, summary: 'artboard file deleted' });
    await afterDsChange(p, 'human', rel);
    return c.json({ ok: true });
  });
});

registerDesignSystems(app);
registerLinkPage(app);
registerPptxSlides(app);
registerDeckMotion(app);
registerConvertPage(app);
registerAssets(app);
registerDashboards(app);
registerRuns(app);
registerHistory(app);
registerAi(app);
registerDelegate(app);
registerExport(app);
registerPng(app);
registerGit(app);
registerVersions(app);
registerMotion(app);
registerContent(app);
registerMarkdownFiles(app);

// ---------------------------------------------------------------- MCP

/**
 * The command line's commands as MCP tools (mcp.ts), over Streamable HTTP with JSON replies. A page
 * on another site must not drive it through the person's browser, so a request carrying an Origin
 * is answered only from this editor's own address or the machine itself.
 */
app.post('/mcp', async (c) => {
  const origin = c.req.header('origin');
  if (origin && !sameMachine(origin, c.req.url)) return c.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Origin not allowed' } }, 403);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }
  const lang = langOf(c);
  const replies = (await Promise.all((Array.isArray(body) ? body : [body]).map((m) => handleMcp(m, lang, true, c.req.raw.signal, c.req.header('x-dc-png-key'))))).filter((r) => r !== null);
  if (!replies.length) return c.body(null, 202);
  return c.json(Array.isArray(body) ? replies : replies[0]);
});
// no server-sent stream and no sessions to end
app.on(['GET', 'DELETE'], '/mcp', (c) => c.body(null, 405, { allow: 'POST' }));

function sameMachine(origin: string, self: string): boolean {
  try {
    const o = new URL(origin);
    return o.host === new URL(self).host || ['localhost', '127.0.0.1', '[::1]'].includes(o.hostname);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- static

app.use(
  '/sandbox/*',
  async (c, next) => {
    await next();
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Cache-Control', 'no-store');
  },
  serveStatic({ root: relative(process.cwd(), SANDBOX_DIST), rewriteRequestPath: (path) => path.replace(/^\/sandbox/, '') }),
);

if (process.env.NODE_ENV === 'production' || BUNDLED) {
  // the page's script is the SDK build (`sdk/spa.js`); a missing file there is a 404, never the page
  app.use('/sdk/*', serveStatic({ root: relative(process.cwd(), SDK_DIST), rewriteRequestPath: (path) => path.replace(/^\/sdk/, '') }), async (c) => c.notFound());
  app.use('/*', serveStatic({ root: relative(process.cwd(), EDITOR_DIST) }));
  app.get('*', async (c) => c.html(await readFile(join(EDITOR_DIST, 'index.html'), 'utf8')));
}

