import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiConfig,
  ClaudeCommandCheck,
  ClaudeEndpointTest,
  DeletedTabGroup,
  DsUpdate,
  FileState,
  GitState,
  Health,
  ImageState,
  JournalEntry,
  LinkCheck,
  LinkedPage,
  LinkSource,
  ProjectCard,
  Stage,
  StagePlan,
  Turn,
  VersionDetail,
  VersionList,
  VersionMeta,
  VersionRestore,
} from '@dc/core';

/**
 * The backend contract, exercised as HTTP against the reference implementation
 * (`.design/suite-architecture.md` §2.4 and §3 phase 5). These tests import no server module: they
 * start the real server on port 0 and speak to it the way the editor does, so a second backend can
 * be held to the same checks by pointing them at its address.
 *
 * What is pinned here: discovery (protocol and basePath), projects (list and create, including the
 * error body), files (the optimistic baseVersion and its 409 with the current content), the event
 * stream and journal (the ServerEvent and JournalEntry shapes), and Claude Code delegation end to
 * end with a fake `claude` executable (no model, no sign-in). The rest of `ApiClient` is pinned too,
 * one group per resource: project versions, assets/uploads and the files pane, design systems,
 * linked pages, page and deck conversions, copied assets, git and stages, AI configuration (and
 * image-generation state) and doc tab history. Routes that need a running editor, Chrome, ffmpeg or
 * a PPTX corpus are left to the e2e suites that own them (`export`, `pptx`, `archive`, `render`);
 * the note at the end of this file lists them.
 *
 * The server reads DC_PROJECTS, DC_CONFIG and DC_BASE_PATH once, when it is imported, so they are
 * set before the dynamic import in `beforeAll`; the fake `claude` is named in the config file.
 * Nothing here depends on the machine's own git identity, `~/.gitconfig` or a `claude` install: the
 * suite gives git a commit identity and an empty global config, and points every AI route at its
 * fake command, so it behaves the same on a developer's machine and a clean CI runner.
 */

type Layout = typeof import('../src/layout');
type NodeServer = ReturnType<typeof import('@hono/node-server').serve>;

/** The `claude` the server finds: `--version` answers, a request gets a stream-json turn. */
const FAKE_CLAUDE = `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('9.9.9 (contract-fake)');
  process.exit(0);
}
const SID = '11111111-2222-3333-4444-555555555555';
let buf = '';
let done = false;
let failing = false;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line || done) continue;
    let text = '';
    try {
      const msg = JSON.parse(line);
      text = typeof msg.message?.content === 'string' ? msg.message.content : '';
    } catch {
      continue;
    }
    // a request that asks to HANG leaves the process alive so the test can stop it
    if (text.includes('HANG')) continue;
    done = true;
    failing = text.includes('FAIL');
    const match = text.match(/folder: ([^\\n]+?)\\/?\\n/);
    const folder = match ? match[1].replace(/\\/$/, '') : '';
    if (!failing) {
      process.stdout.write(JSON.stringify({ type: 'assistant', session_id: SID, message: { content: [{ type: 'text', text: 'Contract test answer' }] } }) + '\\n');
      process.stdout.write(JSON.stringify({ type: 'assistant', session_id: SID, message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: folder + '/tabs/main.md' } }] } }) + '\\n');
    }
    process.stdout.write(JSON.stringify({ type: 'result', session_id: SID, is_error: failing, result: failing ? 'fake failure' : 'Contract test done' }) + '\\n');
  }
});
process.stdin.on('end', () => process.exit(failing ? 1 : 0));
`;

let root: string;
let projectsDir: string;
let base: string;
let server: NodeServer;
let layout: Layout;
/** the fake `claude` the config names, so a test never reaches the machine's own command */
let fakeCommand: string;

/**
 * The environment the suite gives the git commands it starts, so a clean CI runner (no `user.name`, no
 * `user.email`, no `~/.gitconfig`) behaves like a developer's machine. Identity comes from the variables
 * rather than any config file, and the global and system configs are switched off so a signing rule or a
 * hook from the host cannot reach these commits.
 */
const GIT_ENV = {
  GIT_AUTHOR_NAME: 'Contract Test',
  GIT_AUTHOR_EMAIL: 'contract-test@example.invalid',
  GIT_COMMITTER_NAME: 'Contract Test',
  GIT_COMMITTER_EMAIL: 'contract-test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
} as const;
/** Variables an outer git context (a hook running the tests, an IDE) may set; they would point the commands at another repository. */
const GIT_CONTEXT_VARS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES'];
const savedEnv: Record<string, string | undefined> = {};

/** A request against the running server; `base` has no trailing slash. */
function http(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
}

/** A request whose body is bytes (an upload, a kept file), not JSON. */
function httpBytes(method: string, path: string, bytes: Uint8Array, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${base}${path}`, { method, body: bytes as unknown as BodyInit, headers });
}

/** A 1×1 PNG, the picture the asset and upload routes are held to. */
const PNG = new Uint8Array(
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
);

async function json<T>(res: Response, what: string): Promise<T> {
  expect(res.status, `${what}: ${res.status} ${res.statusText}`).toBe(200);
  return (await res.json()) as T;
}

/** Create a project through the route under test; the name is unique per suite. */
async function newProject(name: string, kind = 'docs'): Promise<string> {
  const res = await http('POST', '/api/projects', { name, title: name, kind });
  const body = (await res.json()) as { ok?: boolean; name?: string };
  expect(res.status, `create ${name}: ${JSON.stringify(body)}`).toBe(200);
  expect(body).toMatchObject({ ok: true, name });
  return name;
}

interface SseFrame {
  event: string;
  data: string;
}

/** Read a `text/event-stream` response one frame at a time, with `\r\n` treated as `\n`. */
async function openEvents(path: string): Promise<{ next(timeoutMs?: number): Promise<SseFrame>; close(): Promise<void> }> {
  const ac = new AbortController();
  const res = await fetch(`${base}${path}`, { headers: { accept: 'text/event-stream' }, signal: ac.signal });
  expect(res.status, 'event stream status').toBe(200);
  expect(res.headers.get('content-type') ?? '', 'event stream content-type').toContain('text/event-stream');
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const next = async (timeoutMs = 10000): Promise<SseFrame> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const sep = buf.indexOf('\n\n');
      if (sep >= 0) {
        const block = buf.slice(0, sep);
        buf = buf.slice(sep + 2);
        const frame: SseFrame = { event: 'message', data: '' };
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) frame.event = line.slice(6).trim();
          else if (line.startsWith('data:')) frame.data += (frame.data ? '\n' : '') + line.slice(5).trim();
        }
        return frame;
      }
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('timed out waiting for an event');
      const read = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out waiting for an event')), left)),
      ]);
      if (read.done) throw new Error('the event stream closed');
      buf += decoder.decode(read.value, { stream: true }).replace(/\r\n/g, '\n');
    }
  };
  const close = async (): Promise<void> => {
    ac.abort();
    await reader.cancel().catch(() => undefined);
  };
  return { next, close };
}

/** Poll the transcript until the turn with this id is no longer running. */
async function waitForTurn(p: string, id: string, timeoutMs = 15000): Promise<Turn> {
  const deadline = Date.now() + timeoutMs;
  let seen: Turn | undefined;
  while (Date.now() < deadline) {
    const turns = await json<Turn[]>(await http('GET', `/api/projects/${p}/transcript`), 'transcript');
    seen = turns.find((t) => t.id === id);
    if (seen && seen.state !== 'running') return seen;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`turn ${id} did not finish; last state ${seen?.state ?? 'missing'}`);
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dc-contract-'));
  projectsDir = join(root, 'projects');
  await mkdir(join(root, 'bin'), { recursive: true });
  await mkdir(projectsDir, { recursive: true });

  // git: an identity of the suite's own and no host config, so `commitFolder` works on a runner with no
  // `user.name`/`user.email` and cannot pick up a developer's signing rule, template or hook (see GIT_ENV)
  const gitConfig = join(root, 'gitconfig');
  await writeFile(gitConfig, '', 'utf8');
  for (const k of [...Object.keys(GIT_ENV), 'GIT_CONFIG_GLOBAL', ...GIT_CONTEXT_VARS]) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  Object.assign(process.env, GIT_ENV, { GIT_CONFIG_GLOBAL: gitConfig });

  process.env.DC_PROJECTS = projectsDir;
  process.env.DC_CONFIG = join(root, 'ai.json');
  process.env.DC_BASE_PATH = '';
  process.env.DC_LOG_LEVEL = 'silent';
  // the suite exercises the unguarded server first; the token tests turn the variable on themselves
  delete process.env.DC_API_TOKEN;

  // the fake claude: a script on Linux/macOS, a .cmd shim on Windows (the server runs batch files through cmd.exe)
  fakeCommand = join(root, 'bin', process.platform === 'win32' ? 'fake-claude.mjs' : 'claude');
  const command = process.platform === 'win32' ? join(root, 'bin', 'claude.cmd') : fakeCommand;
  await writeFile(fakeCommand, FAKE_CLAUDE, { mode: 0o755 });
  if (process.platform === 'win32') await writeFile(command, `@echo off\r\nnode "%~dp0fake-claude.mjs" %*\r\n`, 'utf8');
  // the command is a config setting (.design/config-env.md): naming it here keeps the machine's own claude out of the tests
  await writeFile(process.env.DC_CONFIG, JSON.stringify({ version: 1, ai: { claudeCommand: command } }) + '\n');
  fakeCommand = command;

  layout = await import('../src/layout');
  // Serve the real Hono app on a port of its own. `startServer` (serve.ts) is left out on purpose:
  // its file watcher spends inotify watches per test worker and fails with EMFILE on a busy machine,
  // and this contract is about the routes, which are what `app` is.
  const { app } = await import('../src/app');
  const { serve } = await import('@hono/node-server');
  const port = await new Promise<number>((ok, fail) => {
    const listener = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (info) => ok(info.port));
    listener.once('error', fail);
    server = listener;
  });
  base = `http://127.0.0.1:${port}`;
}, 30000);

afterAll(async () => {
  if (server) {
    // sockets kept alive by fetch would otherwise hold close() open
    (server as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise<void>((ok) => server.close(() => ok()));
  }
  // the automatic version snapshot may still be writing under `.history/` as the folder goes
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  delete process.env.DC_PROJECTS;
  delete process.env.DC_CONFIG;
  delete process.env.DC_BASE_PATH;
  delete process.env.DC_LOG_LEVEL;
  delete process.env.DC_API_TOKEN;
  // give the git environment back as it was found
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('discovery', () => {
  it('reports the host contract version, the base path and its capabilities', async () => {
    const health = await json<Health>(await http('GET', '/api/health'), 'health');
    expect(health).toMatchObject({ ok: true, protocol: 2, basePath: layout.BASE_PATH });
    expect(health.protocol).toBe(layout.PROTOCOL);
    expect(health.version).toBe(layout.VERSION);
    expect(typeof health.version).toBe('string');
    expect(typeof health.projectsDir).toBe('string');
    expect(typeof health.projectsPath).toBe('string');
    expect(typeof health.links).toBe('boolean');
    // the fake command answers `--version`, so the server says Claude Code is available
    expect(health.claudeCli, 'the fake claude should answer --version').toBe(true);
    // the key never leaves the server: health carries no credential field
    expect(Object.keys(health).some((k) => /key|token|auth/i.test(k))).toBe(false);
  });
});

describe('projects', () => {
  it('lists cards of the contract shape and includes a project it created', async () => {
    const before = await json<ProjectCard[]>(await http('GET', '/api/projects'), 'list projects');
    expect(Array.isArray(before)).toBe(true);
    for (const card of before) {
      expect(typeof card.name).toBe('string');
      expect(typeof card.title).toBe('string');
      expect(typeof card.kind).toBe('string');
      expect(card.updatedAt === null || typeof card.updatedAt === 'string').toBe(true);
      expect(typeof card.count).toBe('number');
      expect(typeof card.preview).toBe('object');
    }

    const name = await newProject('contract-projects');
    const after = await json<ProjectCard[]>(await http('GET', '/api/projects'), 'list projects again');
    const card = after.find((c) => c.name === name);
    expect(card, `listed project ${name}`).toBeDefined();
    expect(card).toMatchObject({ name, title: name, kind: 'docs' });
  });

  it('refuses a bad name and a duplicate with a stable error code', async () => {
    const bad = await http('POST', '/api/projects', { name: '../escape', title: 'x', kind: 'docs' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ code: 'badProjectName' });

    await newProject('contract-duplicate');
    const dup = await http('POST', '/api/projects', { name: 'contract-duplicate', title: 'x', kind: 'docs' });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ code: 'projectExists' });
  });

  it('checks a new project\'s size against the shared size model', async () => {
    const make = (name: string, kind: string, size: unknown) => http('POST', '/api/projects', { name, title: name, kind, size });
    const big = await make('contract-size-big', 'design', [7681, 100]);
    expect(big.status).toBe(400);
    expect(await big.json()).toMatchObject({ code: 'badSize' });
    const fluid = await make('contract-size-doc', 'docs', [800, 600]);
    expect(fluid.status).toBe(400);
    expect(await fluid.json()).toMatchObject({ code: 'sizeNotForKind' });
    const ok = await make('contract-size-deck', 'slides', [1280.4, 720]);
    expect(ok.status).toBe(200);
    const { files } = await json<{ files: Record<string, FileState> }>(await http('GET', '/api/projects/contract-size-deck/files'), 'the deck\'s files');
    const deck = JSON.parse(files['deck.json'].content);
    expect(deck.size).toEqual([1280, 720]);
  });

  it('answers the name a project goes by now and the name a new project was given', async () => {
    const p = await newProject('contract-resolve');
    expect(await json<{ name: string }>(await http('GET', `/api/resolve/${p}`), 'resolve a project')).toEqual({ name: p });
    expect(await json<{ name: string }>(await http('GET', '/api/resolve/contract-unknown'), 'resolve an unknown name')).toEqual({
      name: 'contract-unknown',
    });
  });
});

describe('project settings', () => {
  it('renames a project in its index and files it under a launcher group, and refuses an empty title', async () => {
    const p = await newProject('contract-patch');

    const files = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files before the rename');
    expect((JSON.parse(files.files['doc.json'].content) as { title: string }).title).toBe(p);

    const patched = await json<{ ok: true; groups: unknown }>(await http('PATCH', `/api/projects/${p}`, { title: 'Renamed contract' }), 'rename a project');
    expect(patched.ok).toBe(true);
    const after = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files after the rename');
    expect((JSON.parse(after.files['doc.json'].content) as { title: string }).title).toBe('Renamed contract');

    const empty = await http('PATCH', `/api/projects/${p}`, { title: '   ' });
    expect(empty.status).toBe(400);
    expect(await empty.json()).toMatchObject({ code: 'emptyTitle' });

    const grouped = await http('PATCH', `/api/projects/${p}`, { group: 'Contract' });
    expect((await json<{ ok: true }>(grouped, 'file under a group')).ok).toBe(true);
    const cards = await json<ProjectCard[]>(await http('GET', '/api/projects'), 'launcher cards after grouping');
    expect(cards.find((c) => c.name === p)).toMatchObject({ title: 'Renamed contract', group: 'Contract' });

    const unknown = await http('PATCH', '/api/projects/contract-no-such-project', { title: 'x' });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ code: 'noProject' });
  });
});

describe('files', () => {
  it('writes with baseVersion, refuses a stale one with 409 and the current file, and reports unchanged writes', async () => {
    const p = await newProject('contract-files');
    const rel = 'tabs/second.md';

    // the starter files come back as FileState (text plus the hash a write must name)
    const files = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files');
    expect(files.files['tabs/main.md']).toMatchObject({ content: expect.any(String), version: expect.stringMatching(/^[0-9a-f]{12}$/) });

    // a new file: baseVersion null
    const created = await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent(rel)}`, { content: '# one\n', baseVersion: null, actor: 'human' });
    const { version } = await json<{ version: string }>(created, 'create file');
    expect(version).toMatch(/^[0-9a-f]{12}$/);

    // a write naming the version the file did not have is a conflict, and carries the current content
    const stale = await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent(rel)}`, { content: '# two\n', baseVersion: null, actor: 'human' });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: 'conflict', current: { content: '# one\n', version } });

    // naming the current version writes, and answers the new version
    const written = await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent(rel)}`, { content: '# two\n', baseVersion: version, actor: 'human' });
    const next = await json<{ version: string }>(written, 'update file');
    expect(next.version).toMatch(/^[0-9a-f]{12}$/);
    expect(next.version).not.toBe(version);

    // writing the content it already has is not an error and does not make a new version
    const same = await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent(rel)}`, { content: '# two\n', baseVersion: next.version, actor: 'human' });
    expect(await json<{ version: string; unchanged?: boolean }>(same, 'unchanged write')).toEqual({ version: next.version, unchanged: true });

    // the file is now what was written
    const again = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files again');
    expect(again.files[rel]).toEqual({ content: '# two\n', version: next.version });

    // a stale delete is a conflict too; the current one removes the file
    const staleDelete = await http('DELETE', `/api/projects/${p}/file?path=${encodeURIComponent(rel)}&baseVersion=${version}`);
    expect(staleDelete.status).toBe(409);
    expect(await staleDelete.json()).toMatchObject({ error: 'conflict', current: { version: next.version } });
    const deleted = await http('DELETE', `/api/projects/${p}/file?path=${encodeURIComponent(rel)}&baseVersion=${next.version}`);
    expect(await json<{ ok: true }>(deleted, 'delete file')).toEqual({ ok: true });
    const after = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files after delete');
    expect(after.files[rel]).toBeUndefined();
  });

  it('refuses a path outside the project files and a write with no content, with stable codes', async () => {
    const p = await newProject('contract-file-errors');
    const outside = await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent('../evil.txt')}`, { content: 'x', baseVersion: null, actor: 'human' });
    expect(outside.status).toBe(400);
    expect(await outside.json()).toMatchObject({ code: 'notProjectFile' });

    const missing = await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent('tabs/main.md')}`, { baseVersion: null, actor: 'human' });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ code: 'contentMissing' });
  });
});

describe('events and journal', () => {
  it('streams a hello frame, then the file event for a write, of the ServerEvent shape', async () => {
    const p = await newProject('contract-events');
    const rel = 'tabs/streamed.md';
    const events = await openEvents(`/api/projects/${p}/events`);
    try {
      const hello = await events.next();
      expect(hello).toEqual({ event: 'hello', data: '{}' });

      const res = await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent(rel)}`, { content: '# streamed\n', baseVersion: null, actor: 'human' });
      const { version } = await json<{ version: string }>(res, 'write for the stream');

      const frame = await events.next();
      expect(frame.event).toBe('message');
      const event = JSON.parse(frame.data) as Record<string, unknown>;
      expect(event).toEqual({ type: 'file', path: rel, content: '# streamed\n', version, actor: 'human' });
    } finally {
      await events.close();
    }
  });

  it('records the write in the journal as a JournalEntry', async () => {
    const p = await newProject('contract-journal');
    const res = await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent('tabs/journaled.md')}`, { content: '# journaled\n', baseVersion: null, actor: 'human', summary: 'a contract write' });
    const { version } = await json<{ version: string }>(res, 'write for the journal');

    const entries = await json<JournalEntry[]>(await http('GET', `/api/projects/${p}/journal`), 'journal');
    expect(Array.isArray(entries)).toBe(true);
    for (const entry of entries) {
      expect(typeof entry.id).toBe('string');
      expect(typeof entry.at).toBe('string');
      expect(typeof entry.file).toBe('string');
      expect(typeof entry.summary).toBe('string');
      expect(['human', 'claude', 'external', 'jquery', 'undo']).toContain(entry.actor);
    }
    const mine = entries.find((e) => e.file === 'tabs/journaled.md' && e.version === version);
    expect(mine, 'the write in the journal').toMatchObject({ actor: 'human', summary: 'a contract write' });
  });
});

describe('Claude Code delegation', () => {
  it('starts a turn, streams it to done, keeps the conversation and records the files it touched', async () => {
    const p = await newProject('contract-delegate');
    // the server resolved the fake named in the config, not the machine's own claude
    const ai = await json<{ claudeFound: { path: string | null } }>(await http('GET', '/api/ai-config'), 'ai config');
    expect(ai.claudeFound.path).toBe(fakeCommand);

    const started = await http('POST', `/api/projects/${p}/delegate`, { prompt: 'Say hello.' });
    const { id } = await json<{ id: string }>(started, 'start delegation');
    expect(id).toMatch(/^[0-9a-f]{8}$/);

    const turn = await waitForTurn(p, id);
    expect(turn).toMatchObject({ id, agent: 'claude', prompt: 'Say hello.', source: 'editor', state: 'done' });
    expect(turn.answer).toBe('Contract test done');
    expect(turn.entries.some((e) => e.role === 'assistant' && e.content === 'Contract test answer')).toBe(true);
    expect(turn.files).toContain('tabs/main.md');

    // the turn's session is the project's conversation, which the next request continues
    const conversation = await json<{ session: string; prompt: string; at: number } | null>(
      await http('GET', `/api/projects/${p}/conversation`),
      'conversation',
    );
    expect(conversation).toMatchObject({ session: '11111111-2222-3333-4444-555555555555', prompt: 'Say hello.' });
    expect(typeof conversation!.at).toBe('number');
  });

  it('reports a failing run as an error, and stops a running one', async () => {
    const p = await newProject('contract-delegate-control');

    const failed = await http('POST', `/api/projects/${p}/delegate`, { prompt: 'FAIL now', fresh: true });
    const failedId = (await json<{ id: string }>(failed, 'start failing delegation')).id;
    const failedTurn = await waitForTurn(p, failedId);
    expect(failedTurn.state).toBe('error');
    expect(failedTurn.answer).toContain('fake failure');

    const hanging = await http('POST', `/api/projects/${p}/delegate`, { prompt: 'HANG here', fresh: true });
    const hangingId = (await json<{ id: string }>(hanging, 'start hanging delegation')).id;
    const stopped = await http('DELETE', `/api/projects/${p}/delegate/${hangingId}`);
    expect(await json<{ ok: boolean }>(stopped, 'stop delegation')).toEqual({ ok: true });
    const stoppedTurn = await waitForTurn(p, hangingId);
    expect(stoppedTurn.state).toBe('stopped');

    // a run that is not running here cannot be stopped
    const gone = await http('DELETE', `/api/projects/${p}/delegate/doesnotexist`);
    expect(gone.status).toBe(404);
    expect(await gone.json()).toMatchObject({ code: 'taskFinished' });
  });
});

describe('project version history', () => {
  it('saves a manual version, diffs it against the project, restores it and lists the versions around it', async () => {
    const p = await newProject('contract-versions');

    // a fresh project has no snapshot, but the timeline still reports its disk use and retention rule
    const empty = await json<VersionList>(await http('GET', `/api/projects/${p}/versions`), 'versions');
    expect(empty.versions).toEqual([]);
    expect(empty.usage).toEqual({ bytes: expect.any(Number), objects: expect.any(Number) });
    expect(empty.limits).toEqual({ keep: expect.any(Number), days: expect.any(Number), everyMs: expect.any(Number) });

    // a manual version is always taken (an automatic one of unchanged files is not)
    const made = await json<{ version: VersionMeta | null }>(
      await http('POST', `/api/projects/${p}/versions`, { note: 'contract baseline' }),
      'save a version',
    );
    expect(made.version, 'a manual version is always saved').not.toBeNull();
    const first = made.version!;
    expect(first).toMatchObject({ trigger: 'manual', note: 'contract baseline' });
    expect(first.id).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-[a-z0-9]{4})?$/);
    expect(typeof first.at).toBe('string');
    expect(first.files).toBeGreaterThan(0);
    expect(first.bytes).toBeGreaterThan(0);

    const before = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files before');
    const original = before.files['tabs/main.md'];
    const write = await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent('tabs/main.md')}`, {
      content: '# rewritten\n',
      baseVersion: original.version,
      actor: 'human',
    });
    expect(write.status).toBe(200);

    // the version's diff is against the project as it is now, and its totals count its own changes
    const detail = await json<VersionDetail>(await http('GET', `/api/projects/${p}/versions/${first.id}`), 'version detail');
    expect(detail.version.id).toBe(first.id);
    expect(detail.changes.find((c) => c.path === 'tabs/main.md')).toMatchObject({ status: 'changed' });
    const counted = detail.totals.changed + detail.totals.added + detail.totals.removed + detail.totals.same;
    expect(counted).toBe(detail.changes.length);

    // restoring writes the version forward and keeps both the state it replaced and the result as versions
    const restored = await json<VersionRestore>(await http('POST', `/api/projects/${p}/versions/${first.id}/restore`), 'restore a version');
    expect(restored).toMatchObject({ restored: first.id, same: false, binary: 0 });
    expect(restored.backup, 'the state the restore replaced is kept as a version').toEqual(expect.any(String));
    expect(restored.version, 'the restored state is a version of its own').toEqual(expect.any(String));
    expect(restored.files).toContainEqual({ path: 'tabs/main.md', before: '# rewritten\n', after: original.content });

    const after = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files after');
    expect(after.files['tabs/main.md'].content).toBe(original.content);

    // newest first, and the restore's own versions are on the timeline
    const list = await json<VersionList>(await http('GET', `/api/projects/${p}/versions`), 'versions after restore');
    const ids = list.versions.map((v) => v.id);
    expect(ids).toContain(first.id);
    expect(ids).toContain(restored.backup);
    expect(ids).toContain(restored.version);
    expect([...ids].sort().reverse()).toEqual(ids);
  });

  it('refuses an unknown version id and an unknown project with stable codes', async () => {
    const p = await newProject('contract-versions-errors');

    const missing = await http('GET', `/api/projects/${p}/versions/not-a-version`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: 'versionMissing' });

    const restore = await http('POST', `/api/projects/${p}/versions/not-a-version/restore`);
    expect(restore.status).toBe(404);
    expect(await restore.json()).toMatchObject({ code: 'versionMissing' });

    const absent = await http('GET', '/api/projects/contract-no-such-project/versions');
    expect(absent.status).toBe(404);
    expect(await absent.json()).toMatchObject({ code: 'noProject' });
  });
});

describe('assets, uploads and the files pane', () => {
  it('stores a picture by content, lists it, serves it through entry and raw, and removes it', async () => {
    const p = await newProject('contract-assets');
    const store = () => httpBytes('POST', `/api/projects/${p}/assets?name=logo.png`, PNG);

    const stored = await json<{ path: string; size: number; type: string }>(await store(), 'upload an asset');
    expect(stored).toMatchObject({ size: PNG.length, type: 'image/png' });
    expect(stored.path).toMatch(/^assets\/logo-[0-9a-f]{8}\.png$/);

    // the same bytes under the same name are kept once
    expect((await json<{ path: string }>(await store(), 'the same asset again')).path).toBe(stored.path);

    const assets = await json<{ path: string; size: number }[]>(await http('GET', `/api/projects/${p}/assets`), 'list assets');
    expect(assets).toContainEqual({ path: stored.path, size: PNG.length });

    const { entries } = await json<{ entries: { path: string; size: number; mtime: number }[] }>(
      await http('GET', `/api/projects/${p}/entries`),
      'files pane entries',
    );
    const entry = entries.find((e) => e.path === stored.path);
    expect(entry).toMatchObject({ path: stored.path, size: PNG.length });
    expect(typeof entry!.mtime).toBe('number');

    // the files pane's preview never runs what it serves
    const read = await fetch(`${base}/api/projects/${p}/entry?path=${encodeURIComponent(stored.path)}`);
    expect(read.status).toBe(200);
    expect(read.headers.get('content-type')).toBe('image/png');
    expect(read.headers.get('x-content-type-options')).toBe('nosniff');
    expect(read.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(PNG);

    const raw = await fetch(`${base}/api/projects/${p}/raw/${stored.path}`);
    expect(raw.status).toBe(200);
    expect(raw.headers.get('content-type')).toBe('image/png');
    expect(raw.headers.get('access-control-allow-origin')).toBe('*');
    const etag = raw.headers.get('etag');
    expect(etag).toMatch(/^"[0-9a-f]{16}"$/);
    expect(new Uint8Array(await raw.arrayBuffer())).toEqual(PNG);
    const cached = await fetch(`${base}/api/projects/${p}/raw/${stored.path}`, { headers: { 'if-none-match': etag! } });
    expect(cached.status).toBe(304);

    expect(await json<{ ok: true }>(await http('DELETE', `/api/projects/${p}/assets?path=${encodeURIComponent(stored.path)}`), 'remove an asset')).toEqual({
      ok: true,
    });
    expect((await fetch(`${base}/api/projects/${p}/raw/${stored.path}`)).status).toBe(404);
    const after = await json<{ path: string }[]>(await http('GET', `/api/projects/${p}/assets`), 'assets after');
    expect(after.some((a) => a.path === stored.path)).toBe(false);
  });

  it('keeps an imported folder file at its own path, names attachments under uploads/ and refuses what it cannot keep', async () => {
    const p = await newProject('contract-uploads');
    const rel = 'uploads/contract-site-abc/logo.png';

    // a file of a folder a person imported keeps the folder's own tree, so the page's links still hold
    const kept = await httpBytes('PUT', `/api/projects/${p}/uploads?path=${encodeURIComponent(rel)}`, PNG);
    expect(await json<{ path: string; size: number }>(kept, 'keep an imported file')).toEqual({ path: rel, size: PNG.length });
    const readBack = await fetch(`${base}/api/projects/${p}/entry?path=${encodeURIComponent(rel)}`);
    expect(readBack.status).toBe(200);
    expect(new Uint8Array(await readBack.arrayBuffer())).toEqual(PNG);

    // a file attached to a request goes under uploads/, named by content
    const attached = await json<{ path: string; size: number; type: string }>(
      await httpBytes('POST', `/api/projects/${p}/assets?dir=uploads&name=note.txt`, new TextEncoder().encode('hello')),
      'attach a file',
    );
    expect(attached.path).toMatch(/^uploads\/note-[0-9a-f]{8}\.txt$/);
    expect(attached.type).toContain('text/plain');
    expect(attached.size).toBe(5);

    // an attachment the request bar uploaded and never sent can be taken back, once; one there before cannot
    const again = await json<{ created?: boolean }>(await httpBytes('POST', `/api/projects/${p}/assets?dir=uploads&name=note.txt`, new TextEncoder().encode('hello')), 'attach it again');
    expect(again.created).toBe(false);
    const fresh = await json<{ path: string; created?: boolean }>(await httpBytes('POST', `/api/projects/${p}/assets?dir=uploads&name=draft.txt`, new TextEncoder().encode('draft only')), 'attach a draft file');
    expect(fresh.created).toBe(true);
    const discard = (path: string) => http('DELETE', `/api/projects/${p}/uploads?path=${encodeURIComponent(path)}`);
    expect(await json<{ removed: boolean }>(await discard(fresh.path), 'discard the draft file')).toEqual({ removed: true });
    expect((await http('GET', `/api/projects/${p}/raw/${fresh.path}`)).status).toBe(404);
    expect(await json<{ removed: boolean }>(await discard(fresh.path), 'discard it twice')).toEqual({ removed: false });
    expect((await discard('canvas.json')).status).toBe(400);

    const cannot = await httpBytes('PUT', `/api/projects/${p}/uploads?path=${encodeURIComponent('assets/evil.png')}`, PNG);
    expect(cannot.status).toBe(400);
    expect(await cannot.json()).toMatchObject({ code: 'cannotKeep' });

    const unsupported = await httpBytes('POST', `/api/projects/${p}/assets?name=evil.exe`, new TextEncoder().encode('x'));
    expect(unsupported.status).toBe(400);
    expect(await unsupported.json()).toMatchObject({ code: 'unsupportedFileType' });

    const empty = await httpBytes('POST', `/api/projects/${p}/assets?name=empty.png`, new Uint8Array());
    expect(empty.status).toBe(400);
    expect(await empty.json()).toMatchObject({ code: 'emptyFile' });

    const outside = await http('GET', `/api/projects/${p}/entry?path=${encodeURIComponent('../secret.txt')}`);
    expect(outside.status).toBe(400);
    expect(await outside.json()).toMatchObject({ code: 'notProjectFile' });

    // a file that is not there is a 404 with a stable code, through the pane and through /raw alike
    const missingEntry = await fetch(`${base}/api/projects/${p}/entry?path=${encodeURIComponent('assets/missing.png')}`);
    expect(missingEntry.status).toBe(404);
    expect(await missingEntry.json()).toMatchObject({ code: 'notFound' });
    const missingRaw = await fetch(`${base}/api/projects/${p}/raw/assets/missing.png`);
    expect(missingRaw.status).toBe(404);
    expect(await missingRaw.json()).toMatchObject({ code: 'notFound' });
  });
});

describe('design systems', () => {
  it('installs a built-in look, reports it current, serves its source and removes it', async () => {
    const p = await newProject('contract-ds', 'design');

    const installed = await json<{ record: { namespace: string; title: string; artifact: string; version: string }; fonts: string[] }>(
      await http('POST', `/api/projects/${p}/design-systems`, { look: 'wechat' }),
      'install a look',
    );
    expect(installed.record).toMatchObject({ namespace: 'look-wechat', artifact: 'builtin:wechat' });
    expect(installed.record.version).toMatch(/^[0-9a-f]{12}$/);
    expect(Array.isArray(installed.fonts)).toBe(true);

    // the project keeps its own copy of the tokens under ds/<namespace>/. A built-in look's copy is
    // written with the record's translated title, while `record.version` is the source's own; what
    // the check and the source route report for the copy is the source version.
    const files = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files with a system');
    const copy = files.files['ds/look-wechat/tokens.json'];
    expect(copy).toMatchObject({ content: expect.any(String) });

    const checked = await json<{ systems: DsUpdate[] }>(await http('POST', `/api/projects/${p}/design-systems/check`), 'check systems');
    const system = checked.systems.find((s) => s.namespace === 'look-wechat');
    expect(system).toMatchObject({ artifact: 'builtin:wechat', state: 'current' });
    expect(system!.version).toBe(copy.version);

    const source = await json<{ tokens: string; version: string; title: string; artifact: string; source: { look?: string; from?: string }; state: string }>(
      await http('GET', `/api/projects/${p}/design-systems/source?namespace=look-wechat`),
      'system source',
    );
    expect(source).toMatchObject({ artifact: 'builtin:wechat', version: system!.version, state: 'current', source: { look: 'wechat' } });
    expect(source.tokens).toBe(copy.content);

    expect(await json<{ ok: true }>(await http('DELETE', `/api/projects/${p}/design-systems?namespace=look-wechat`), 'remove a system')).toEqual({ ok: true });
    const after = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files after removal');
    expect(after.files['ds/look-wechat/tokens.json']).toBeUndefined();
    const checkedAfter = await json<{ systems: DsUpdate[] }>(await http('POST', `/api/projects/${p}/design-systems/check`), 'check after removal');
    expect(checkedAfter.systems).toEqual([]);
  });

  it("installs another project's system and says where its tokens came from", async () => {
    const source = await newProject('contract-ds-source', 'design-system');
    const p = await newProject('contract-ds-from-project', 'design');

    const installed = await json<{ record: { namespace: string; artifact: string; version: string } }>(
      await http('POST', `/api/projects/${p}/design-systems`, { from: source }),
      'install a project system',
    );
    expect(installed.record).toMatchObject({ artifact: `projects/${source}` });
    expect(installed.record.namespace).toMatch(/^[a-z0-9][a-z0-9_-]{0,63}$/);

    const checked = await json<{ systems: DsUpdate[] }>(await http('POST', `/api/projects/${p}/design-systems/check`), 'check a project system');
    expect(checked.systems.find((s) => s.namespace === installed.record.namespace)).toMatchObject({
      state: 'current',
      artifact: `projects/${source}`,
      version: installed.record.version,
    });

    const info = await json<{ artifact: string; source: { from?: string } }>(
      await http('GET', `/api/projects/${p}/design-systems/source?namespace=${installed.record.namespace}`),
      'project system source',
    );
    expect(info).toMatchObject({ artifact: `projects/${source}`, source: { from: source } });
  });

  it('refuses a bad look, two sources at once, a kind that cannot take one and a project that is not a system', async () => {
    const canvas = await newProject('contract-ds-errors', 'design');
    const dashboard = await newProject('contract-ds-dashboard', 'dashboard');

    const badLook = await http('POST', `/api/projects/${canvas}/design-systems`, { look: 'not-a-look' });
    expect(badLook.status).toBe(400);
    expect(await badLook.json()).toMatchObject({ code: 'badLook' });

    const both = await http('POST', `/api/projects/${canvas}/design-systems`, { look: 'wechat', from: 'contract-ds-errors' });
    expect(both.status).toBe(400);
    expect(await both.json()).toMatchObject({ code: 'badDesignSystemName' });

    const wrongKind = await http('POST', `/api/projects/${dashboard}/design-systems`, { look: 'wechat' });
    expect(wrongKind.status).toBe(400);
    expect(await wrongKind.json()).toMatchObject({ code: 'installOnlyInto' });

    const notDs = await http('POST', `/api/projects/${canvas}/design-systems`, { from: 'contract-ds-errors' });
    expect(notDs.status).toBe(404);
    expect(await notDs.json()).toMatchObject({ code: 'notDesignSystem' });

    const badNamespace = await http('GET', `/api/projects/${canvas}/design-systems/source?namespace=${encodeURIComponent('../x')}`);
    expect(badNamespace.status).toBe(400);
    expect(await badNamespace.json()).toMatchObject({ code: 'badNamespace' });

    const unknown = await http('GET', `/api/projects/${canvas}/design-systems/source?namespace=nope`);
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ code: 'noDesignSystem' });
  });
});

describe('linked pages', () => {
  it('copies a page live with a record of where it came from, notices the original changing, updates, undoes and unlinks', async () => {
    const src = await newProject('contract-link-src', 'design');
    const dst = await newProject('contract-link-dst', 'slides');
    const page = 'Main.dc.html';

    // the picker: the source with its pages and how this deck can show them
    const { sources } = await json<{ sources: LinkSource[] }>(await http('GET', `/api/projects/${dst}/link-sources`), 'link sources');
    const offered = sources.find((s) => s.name === src);
    expect(offered).toMatchObject({ kind: 'design', modes: ['live', 'image'] });
    expect(offered!.pages.map((x) => x.page)).toContain(page);

    const linked = await json<{ record: LinkedPage; size: [number, number] | null; title: string }>(
      await http('POST', `/api/projects/${dst}/link-page`, { from: src, page, mode: 'live' }),
      'link a page',
    );
    expect(linked.record).toMatchObject({ from: `projects/${src}`, kind: 'design', page, mode: 'live' });
    expect(linked.record.path).toMatch(new RegExp(`^uploads/${src}-[^/]+/${page.replace('.', '\\.')}$`));
    expect(linked.record.at).toMatch(/^sha1:[0-9a-f]{40}$/);
    expect(linked.record.copiedAt).toEqual(expect.any(String));
    expect(linked.record.poster).toEqual(expect.any(String));
    expect(linked.size).toEqual([1200, 760]);
    expect(linked.title).toBe(src);

    // the copy is an ordinary file of this project now
    const dstFiles = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${dst}/files`), 'files with a linked page');
    expect(dstFiles.files[linked.record.path]).toMatchObject({ content: expect.any(String) });

    const checkpoint = async () => {
      const { links } = await json<{ links: LinkCheck[] }>(await http('POST', `/api/projects/${dst}/link-check`, {}), 'link check');
      return links.find((l) => l.path === linked.record.path);
    };
    expect(await checkpoint()).toMatchObject({ state: 'current', project: src, title: src });

    // the picture beside a live copy, at the path the record already names
    const poster = await json<{ poster: string; size: [number, number] | null }>(
      await http('POST', `/api/projects/${dst}/link-poster`, { path: linked.record.path }),
      'link poster',
    );
    expect(poster.poster).toBe(linked.record.poster);
    expect(poster.size === null || (Array.isArray(poster.size) && poster.size.length === 2)).toBe(true);

    // change the original, then update the copy and take the update back
    const srcFiles = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${src}/files`), 'source files');
    const board = srcFiles.files[page];
    const edit = await http('PUT', `/api/projects/${src}/file?path=${encodeURIComponent(page)}`, {
      content: board.content + '<!-- contract change -->\n',
      baseVersion: board.version,
      actor: 'human',
    });
    expect(edit.status).toBe(200);
    expect(await checkpoint()).toMatchObject({ state: 'changed' });

    const refreshed = await json<{ record: LinkedPage; changed: boolean; size: [number, number] | null }>(
      await http('POST', `/api/projects/${dst}/link-refresh`, { path: linked.record.path }),
      'refresh a linked page',
    );
    expect(refreshed.changed).toBe(true);
    expect(refreshed.record.at).not.toBe(linked.record.at);
    expect(refreshed.size).toBeNull();
    expect(await checkpoint()).toMatchObject({ state: 'current' });

    const undone = await json<{ record: LinkedPage }>(await http('POST', `/api/projects/${dst}/link-undo`, { path: linked.record.path }), 'undo a linked update');
    expect(undone.record.at).toBe(linked.record.at);
    expect(await checkpoint()).toMatchObject({ state: 'changed' });

    // let go of the original: the record goes, the copy stays
    const unlinked = await json<{ record: LinkedPage }>(await http('POST', `/api/projects/${dst}/link-unlink`, { path: linked.record.path }), 'unlink a page');
    expect(unlinked.record.path).toBe(linked.record.path);
    expect(await checkpoint()).toBeUndefined();
    const stillThere = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${dst}/files`), 'files after unlink');
    expect(stillThere.files[linked.record.path]).toBeDefined();

    const second = await http('POST', `/api/projects/${dst}/link-unlink`, { path: linked.record.path });
    expect(second.status).toBe(404);
    expect(await second.json()).toMatchObject({ code: 'linkNoRecord' });
  });

  it('refuses a page of itself, a bad or absent source, a page that is not there and a form the target cannot take', async () => {
    const canvas = await newProject('contract-link-canvas', 'design');
    const slides = await newProject('contract-link-slides', 'slides');
    const dashboard = await newProject('contract-link-dashboard', 'dashboard');
    const link = (p: string, body: unknown) => http('POST', `/api/projects/${p}/link-page`, body);

    const self = await link(canvas, { from: canvas, page: 'Main.dc.html' });
    expect(self.status).toBe(400);
    expect(await self.json()).toMatchObject({ code: 'linkSelf' });

    const badFrom = await link(canvas, { from: '../escape', page: 'x' });
    expect(badFrom.status).toBe(400);
    expect(await badFrom.json()).toMatchObject({ code: 'badProjectName' });

    const absent = await link(canvas, { from: 'contract-no-such-project', page: 'x' });
    expect(absent.status).toBe(404);
    expect(await absent.json()).toMatchObject({ code: 'noProject' });

    const noPage = await link(canvas, { from: slides, page: 'not-a-slide', mode: 'image' });
    expect(noPage.status).toBe(404);
    expect(await noPage.json()).toMatchObject({ code: 'linkNoPage' });

    // a canvas takes pictures only, so a live copy of a deck's page is not a form it has
    const notTaken = await link(canvas, { from: slides, page: 'cover', mode: 'live' });
    expect(notTaken.status).toBe(400);
    expect(await notTaken.json()).toMatchObject({ code: 'linkNotTaken' });

    // a dashboard takes no page at all
    const none = await json<{ sources: LinkSource[] }>(await http('GET', `/api/projects/${dashboard}/link-sources`), 'dashboard sources');
    expect(none.sources).toEqual([]);
  });
});

describe('conversions', () => {
  it('sends a slide to a new canvas project and a deck to a new motion piece, with a report', async () => {
    const deck = await newProject('contract-convert-deck', 'slides');

    const made = await json<{ name: string; kind: string; id: string; title: string; losses: number; report: string }>(
      await http('POST', `/api/projects/${deck}/convert-page`, { page: 'cover', to: 'design' }),
      'slide to canvas',
    );
    expect(made).toMatchObject({ kind: 'design', name: 'contract-convert-deck-canvas' });
    expect(made.id).toMatch(/\.dc\.html$/);
    expect(typeof made.title).toBe('string');
    expect(typeof made.losses).toBe('number');
    expect(made.report).toContain('#');

    const cards = await json<ProjectCard[]>(await http('GET', '/api/projects'), 'projects after a conversion');
    expect(cards.find((c) => c.name === made.name)).toMatchObject({ kind: 'design' });
    const files = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${made.name}/files`), 'converted files');
    expect(files.files['canvas.json']).toBeDefined();
    expect(files.files[made.id]).toBeDefined();
    // the report is kept in the new project, beside the editor's own files
    const entries = await json<{ entries: { path: string }[] }>(await http('GET', `/api/projects/${made.name}/entries`), 'converted entries');
    expect(entries.entries.map((e) => e.path)).toContain('CONVERSION.md');

    const motion = await json<{ name: string; scenes: number; skipped: number; report: string }>(
      await http('POST', `/api/projects/${deck}/convert-motion`, {}),
      'deck to motion',
    );
    expect(motion).toMatchObject({ name: 'contract-convert-deck-motion', scenes: 1, skipped: 0 });
    expect(motion.report).toContain('#');
    expect((await json<ProjectCard[]>(await http('GET', '/api/projects'), 'projects after motion')).find((c) => c.name === motion.name)).toMatchObject({
      kind: 'motion',
    });
    const motionFiles = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${motion.name}/files`), 'motion files');
    expect(motionFiles.files['motion.json']).toBeDefined();
  });

  it('takes the next free project name when the one it would use is taken', async () => {
    const deck = await newProject('contract-convert-taken', 'slides');
    await newProject('contract-convert-taken-canvas', 'design');
    const made = await json<{ name: string }>(await http('POST', `/api/projects/${deck}/convert-page`, { page: 'cover', to: 'design' }), 'convert into a taken name');
    expect(made.name).toBe('contract-convert-taken-canvas-2');
  });

  it('refuses a bad target, the source kind itself, a missing page, a bad name and a kind that cannot convert', async () => {
    const deck = await newProject('contract-convert-errors', 'slides');
    const canvas = await newProject('contract-convert-canvas', 'design');
    const dashboard = await newProject('contract-convert-dashboard', 'dashboard');
    const convert = (p: string, body: unknown) => http('POST', `/api/projects/${p}/convert-page`, body);

    const same = await convert(deck, { page: 'cover', to: 'slides' });
    expect(same.status).toBe(400);
    expect(await same.json()).toMatchObject({ code: 'convertPageSameKind' });

    const badTarget = await convert(deck, { page: 'cover', to: 'dashboard' });
    expect(badTarget.status).toBe(400);
    expect(await badTarget.json()).toMatchObject({ code: 'convertPageBadTarget' });

    const noPage = await convert(deck, { page: 'not-a-slide', to: 'design' });
    expect(noPage.status).toBe(404);
    expect(await noPage.json()).toMatchObject({ code: 'convertPageNoPage' });

    const badName = await convert(deck, { page: 'cover', to: 'design', name: '../escape' });
    expect(badName.status).toBe(400);
    expect(await badName.json()).toMatchObject({ code: 'badProjectName' });

    const wrongKind = await convert(dashboard, { page: 'index', to: 'design' });
    expect(wrongKind.status).toBe(400);
    expect(await wrongKind.json()).toMatchObject({ code: 'convertPageNoKind' });

    const motionFrom = await http('POST', `/api/projects/${canvas}/convert-motion`, {});
    expect(motionFrom.status).toBe(400);
    expect(await motionFrom.json()).toMatchObject({ code: 'motionFromSlides' });
  });
});

describe('copied assets', () => {
  it('copies the media a pasted page references and reports what it could not find', async () => {
    const from = await newProject('contract-copy-src', 'design');
    const to = await newProject('contract-copy-dst', 'slides');
    const stored = await json<{ path: string }>(await httpBytes('POST', `/api/projects/${from}/assets?name=pic.png`, PNG), 'source asset');

    const body = await json<{ copied: string[]; missing: string[] }>(
      await http('POST', `/api/projects/${to}/copy-assets`, { from, paths: [stored.path, 'tabs/main.md', '../evil.png', 'assets/missing.png'] }),
      'copy assets',
    );
    expect(body.copied).toContain(stored.path);
    expect(body.missing).toContain('tabs/main.md');
    expect(body.missing).toContain('../evil.png');
    expect(body.missing).toContain('assets/missing.png');

    const read = await fetch(`${base}/api/projects/${to}/raw/${stored.path}`);
    expect(read.status).toBe(200);
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(PNG);
  });

  it('refuses a request without from and paths, and projects that are not there', async () => {
    const to = await newProject('contract-copy-errors', 'docs');

    const bad = await http('POST', `/api/projects/${to}/copy-assets`, { from: 'x' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ code: 'badRequest' });

    const noFrom = await http('POST', `/api/projects/${to}/copy-assets`, { from: 'contract-no-such-project', paths: [] });
    expect(noFrom.status).toBe(404);
    expect(await noFrom.json()).toMatchObject({ code: 'noProject' });

    const noTo = await http('POST', '/api/projects/contract-no-such-project/copy-assets', { from: to, paths: [] });
    expect(noTo.status).toBe(404);
    expect(await noTo.json()).toMatchObject({ code: 'noProject' });
  });
});

describe('git and stages', () => {
  it('commits the project folder, lists the stage, plans a jump back, jumps and refuses a stage it does not have', async () => {
    const p = await newProject('contract-git');

    // no repository yet: a commit has nowhere to land until one is made here
    const initial = await json<GitState>(await http('GET', `/api/projects/${p}/git`), 'git state before');
    expect(initial).toMatchObject({ repo: null, branch: '', changes: 0 });
    expect(initial.folder).toContain(p);

    const made = await json<{ ok: boolean; output: string }>(
      await http('POST', `/api/projects/${p}/commit`, { message: 'contract: first', init: true }),
      'commit with a new repository',
    );
    expect(made.ok).toBe(true);
    expect(made.output).toMatch(/^[0-9a-f]{7,} contract: first$/);

    const state = await json<GitState>(await http('GET', `/api/projects/${p}/git`), 'git state after');
    expect(state.repo).toEqual(expect.any(String));
    expect(state.branch.length).toBeGreaterThan(0);
    expect(state.changes).toBe(0);

    const stages = await json<{ repo: boolean; stages: Stage[] }>(await http('GET', `/api/projects/${p}/git/stages`), 'stages');
    expect(stages.repo).toBe(true);
    expect(stages.stages[0]).toMatchObject({ message: 'contract: first' });
    const stage = stages.stages[0].id;
    expect(stage).toMatch(/^[0-9a-f]{7,40}$/);

    const files = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files before the edit');
    const original = files.files['tabs/main.md'];
    const write = await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent('tabs/main.md')}`, {
      content: '# staged edit\n',
      baseVersion: original.version,
      actor: 'human',
    });
    expect(write.status).toBe(200);
    expect((await json<GitState>(await http('GET', `/api/projects/${p}/git`), 'git state dirty')).changes).toBeGreaterThanOrEqual(1);

    // the dry run of the confirm dialog changes nothing
    const plan = await json<StagePlan>(await http('POST', `/api/projects/${p}/git/restore`, { stage, dry: true }), 'restore plan');
    expect(plan).toMatchObject({ dry: true, binary: 0 });
    expect(plan.files).toContainEqual({ path: 'tabs/main.md', before: '# staged edit\n', after: original.content });
    expect((await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files after the plan')).files['tabs/main.md'].content).toBe(
      '# staged edit\n',
    );

    const jumped = await json<StagePlan>(await http('POST', `/api/projects/${p}/git/restore`, { stage }), 'jump back');
    expect(jumped).toMatchObject({ dry: false, binary: 0 });
    expect(jumped.files).toContainEqual({ path: 'tabs/main.md', before: '# staged edit\n', after: original.content });
    expect((await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'files after the jump')).files['tabs/main.md'].content).toBe(
      original.content,
    );

    const badStage = await http('POST', `/api/projects/${p}/git/restore`, { stage: 'deadbeef' });
    expect(badStage.status).toBe(400);
    expect(await badStage.json()).toMatchObject({ code: 'badStage' });

    // nothing to commit is reported, not failed
    const nothing = await json<{ ok: boolean; output: string }>(await http('POST', `/api/projects/${p}/commit`, {}), 'commit nothing');
    expect(nothing.ok).toBe(false);
    expect(typeof nothing.output).toBe('string');
  });

  it('a repository around the projects folder is never used: the project keeps its own', async () => {
    const outer = (...args: string[]) => execFileSync('git', args, { cwd: projectsDir, encoding: 'utf8' }).trim();
    const p = await newProject('contract-git-outer');
    outer('init', '-q');
    try {
      // the folder had once been committed into the outer repository (before projects kept their own)
      outer('add', '-A', '--', p);
      outer('commit', '-q', '-m', 'outer: holds the project');
      const before = outer('log', '--format=%H');

      const state = await json<GitState>(await http('GET', `/api/projects/${p}/git`), 'git state inside an outer repository');
      expect(state).toMatchObject({ repo: null, branch: '', changes: 0 });
      expect(state.outer).toEqual(expect.any(String));
      expect((await json<{ repo: boolean; stages: Stage[] }>(await http('GET', `/api/projects/${p}/git/stages`), 'stages'))).toMatchObject({ repo: false, stages: [] });

      // without consent nothing lands anywhere, the outer repository included
      const refused = await json<{ ok: boolean }>(await http('POST', `/api/projects/${p}/commit`, { message: 'x' }), 'commit without init');
      expect(refused.ok).toBe(false);
      const restore = await http('POST', `/api/projects/${p}/git/restore`, { stage: before.slice(0, 7) });
      expect(restore.status).toBe(400);

      const made = await json<{ ok: boolean; output: string }>(await http('POST', `/api/projects/${p}/commit`, { message: 'own: first', init: true }), 'commit with init');
      expect(made.ok).toBe(true);
      expect(existsSync(join(projectsDir, p, '.git'))).toBe(true);
      expect(existsSync(join(projectsDir, p, '.gitignore'))).toBe(true);
      expect(outer('log', '--format=%H')).toBe(before);
      expect(outer('diff', '--cached', '--name-only')).toBe('');
      const own = await json<GitState>(await http('GET', `/api/projects/${p}/git`), 'git state with its own repository');
      expect(own.repo).toContain(p);
      expect(own.outer ?? null).toBeNull();
      const stages = await json<{ repo: boolean; stages: Stage[] }>(await http('GET', `/api/projects/${p}/git/stages`), 'own stages');
      expect(stages.stages.map((s) => s.message)).toEqual(['own: first']);
    } finally {
      await rm(join(projectsDir, '.git'), { recursive: true, force: true });
    }
  });
});

describe('AI configuration', () => {
  it('reports the resolved settings without a token, saves a card and keeps its key on the server', async () => {
    const config = await json<AiConfig>(await http('GET', '/api/ai-config'), 'ai config');
    expect(config.claudeCli).toBe(true);
    expect(config.claudeFound).toMatchObject({ ok: true, path: expect.any(String) });
    expect(typeof config.claudeFound.version).toBe('string');
    expect(typeof config.box.reachable).toBe('boolean');
    expect(config.claude.mode).toMatchObject({ value: expect.any(String), source: expect.any(String) });
    expect(typeof config.image.ready).toBe('boolean');

    const saved = await http('PUT', '/api/ai-config', { claudeMode: 'box', claudeBoxKey: 'contract-secret-token', claudeBoxModel: 'contract-model' });
    expect(await json<{ ok: true }>(saved, 'save ai config')).toEqual({ ok: true });

    // the key is reported as set and where from, never as itself
    const after = await http('GET', '/api/ai-config');
    const text = await after.text();
    expect(text).not.toContain('contract-secret-token');
    const body = JSON.parse(text) as AiConfig;
    expect(body.claude.mode).toMatchObject({ value: 'box' });
    expect(body.claude.box.key).toMatchObject({ set: true, source: 'saved' });
    expect(body.claude.box.model).toMatchObject({ value: 'contract-model', source: 'saved' });

    expect(await json<{ ok: true }>(await http('DELETE', '/api/ai-config/claude'), 'reset the Claude Code card')).toEqual({ ok: true });
    const cleared = await json<AiConfig>(await http('GET', '/api/ai-config'), 'ai config after reset');
    // the saved card is gone; a host's own ANTHROPIC_* key may still stand in, so assert the source, not `set`
    expect(cleared.claude.box.key.source).not.toBe('saved');
    expect(cleared.claude.box.model.value).not.toBe('contract-model');
  });

  it('checks a claude command without saving it, tests the local sign-in and refuses a bad address', async () => {
    const fake = fakeCommand;

    const found = await json<ClaudeCommandCheck>(await http('POST', '/api/ai-config/claude-command', { command: fake }), 'check a command');
    expect(found).toMatchObject({ ok: true, path: fake });
    expect(found.version).toContain('9.9.9');

    // a saved path that does not answer is reported stale: it may fall back to a `claude` found elsewhere
    const notThere = '/definitely/not/a/claude';
    const missing = await json<ClaudeCommandCheck>(await http('POST', '/api/ai-config/claude-command', { command: notThere }), 'check a missing command');
    expect(missing.stale).toBe(notThere);
    if (missing.ok) expect(missing.path).not.toBe(notThere);
    else expect(missing.path).toBeNull();

    // the command is a field of this card, so the dialog's own state carries it; without it the route would
    // look for `claude` on the PATH, which a clean CI runner does not have (the fake is the whole point)
    const tested = await json<ClaudeEndpointTest>(await http('POST', '/api/ai-config/test-claude', { claudeMode: 'local', claudeCommand: fake }), 'test the local sign-in');
    expect(tested).toMatchObject({ ok: true, local: true });
    expect(typeof tested.ms).toBe('number');

    const bad = await http('PUT', '/api/ai-config', { claudeBaseUrl: 'not-a-url' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ code: 'badBaseUrl' });
  });
});

describe('image-generation settings', () => {
  it("reports a project's switch, turns it off and on, and refuses to write a project that is not there", async () => {
    const p = await newProject('contract-image');

    const state = await json<ImageState>(await http('GET', `/api/projects/${p}/image-gen`), 'image state');
    expect(state).toMatchObject({ configured: expect.any(Boolean), global: expect.any(Boolean), project: true, on: expect.any(Boolean) });
    // `on` is what Claude Code is offered: configured, allowed globally and picked here
    expect(state.on).toBe(state.configured && state.global && state.project);

    const off = await json<ImageState>(await http('PUT', `/api/projects/${p}/image-gen`, { enabled: false }), 'turn pictures off');
    expect(off).toMatchObject({ project: false, on: false });

    const on = await json<ImageState>(await http('PUT', `/api/projects/${p}/image-gen`, { enabled: true }), 'turn pictures on');
    expect(on.project).toBe(true);
    expect(on.on).toBe(on.configured && on.global && on.project);

    const absent = await http('PUT', '/api/projects/contract-no-such-project/image-gen', { enabled: true });
    expect(absent.status).toBe(404);
    expect(await absent.json()).toMatchObject({ code: 'noProject' });

    // reading it for a project that is not there is the same 404, not a made-up state
    const unreadable = await http('GET', '/api/projects/contract-no-such-project/image-gen');
    expect(unreadable.status).toBe(404);
    expect(await unreadable.json()).toMatchObject({ code: 'noProject' });
  });
});

describe('doc tab history', () => {
  it('keeps a tab before it is replaced, serves that copy and lists it', async () => {
    const p = await newProject('contract-tab-history');
    const files = await json<{ files: Record<string, FileState> }>(await http('GET', `/api/projects/${p}/files`), 'tab files');
    const main = files.files['tabs/main.md'];

    const write = await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent('tabs/main.md')}`, {
      content: '# second version\n',
      baseVersion: main.version,
      actor: 'human',
    });
    expect(write.status).toBe(200);

    const snaps = await json<{ id: string; at: string }[]>(await http('GET', `/api/projects/${p}/history?path=${encodeURIComponent('tabs/main.md')}`), 'tab history');
    expect(snaps.length).toBeGreaterThanOrEqual(1);
    expect(snaps[0].id).toEqual(expect.any(String));
    expect(typeof snaps[0].at).toBe('string');

    const item = await json<{ content: string }>(
      await http('GET', `/api/projects/${p}/history/item?path=${encodeURIComponent('tabs/main.md')}&id=${encodeURIComponent(snaps[0].id)}`),
      'a kept tab',
    );
    expect(item.content).toBe(main.content);

    expect(await json<{ ok: true }>(await http('POST', `/api/projects/${p}/history?path=${encodeURIComponent('tabs/main.md')}`), 'keep the tab as it is')).toEqual({
      ok: true,
    });

    const missing = await http('GET', `/api/projects/${p}/history/item?path=${encodeURIComponent('tabs/main.md')}&id=not-a-snapshot`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: 'versionMissing' });
  });

  it('remembers a deleted tab and forgets it when it comes back', async () => {
    const p = await newProject('contract-deleted-tabs');
    const created = await json<{ version: string }>(
      await http('PUT', `/api/projects/${p}/file?path=${encodeURIComponent('tabs/extra.md')}`, { content: '# extra\n', baseVersion: null, actor: 'human' }),
      'create a tab file',
    );
    const removed = await http('DELETE', `/api/projects/${p}/file?path=${encodeURIComponent('tabs/extra.md')}&baseVersion=${created.version}`);
    expect(removed.status).toBe(200);

    const marked = await http('POST', `/api/projects/${p}/history/deleted?path=${encodeURIComponent('tabs/extra.md')}`, {
      index: 0,
      tabs: [{ id: 'extra', title: 'Extra' }],
    });
    expect(await json<{ ok: true }>(marked, 'remember the deleted tab')).toEqual({ ok: true });

    const deleted = await json<DeletedTabGroup[]>(await http('GET', `/api/projects/${p}/history/deleted`), 'deleted tabs');
    const found = deleted.find((g) => g.id === 'extra');
    expect(found).toMatchObject({ title: 'Extra', index: 0, tabs: [{ id: 'extra', title: 'Extra' }] });
    expect(typeof found!.at).toBe('string');

    expect(await json<{ ok: true }>(await http('DELETE', `/api/projects/${p}/history/deleted?path=${encodeURIComponent('tabs/extra.md')}`), 'forget the deleted tab')).toEqual({
      ok: true,
    });
    const after = await json<DeletedTabGroup[]>(await http('GET', `/api/projects/${p}/history/deleted`), 'deleted tabs after');
    expect(after.some((g) => g.id === 'extra')).toBe(false);
  });
});

/**
 * The optional token (`DC_API_TOKEN`, `.design/api-token.md`). The middleware reads the variable
 * per request, so one running server can stand in for both a server that asks for a token and one
 * that does not; every test here leaves the variable as it found it.
 */
describe('the API token', () => {
  afterEach(() => {
    delete process.env.DC_API_TOKEN;
  });

  it('is not asked for when the server has none', async () => {
    const res = await fetch(`${base}/api/projects`);
    expect(res.status).toBe(200);
  });

  it('answers 401 with a stable code when it is missing or wrong, and 200 when it is right', async () => {
    process.env.DC_API_TOKEN = 's3cret';

    const missing = await fetch(`${base}/api/projects`);
    expect(missing.status).toBe(401);
    expect(await missing.json()).toMatchObject({ code: 'unauthorized' });

    const wrong = await fetch(`${base}/api/projects`, { headers: { authorization: 'Bearer nope' } });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toMatchObject({ code: 'unauthorized' });

    const right = await fetch(`${base}/api/projects`, { headers: { authorization: 'Bearer s3cret' } });
    expect(right.status).toBe(200);
    expect(Array.isArray(await right.json())).toBe(true);
  });

  it('guards /mcp as well', async () => {
    process.env.DC_API_TOKEN = 's3cret';
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'unauthorized' });
  });

  it('lets the event stream carry the token as a query, since EventSource cannot send a header', async () => {
    const p = await newProject('contract-api-token-events');
    process.env.DC_API_TOKEN = 's3cret';

    const missing = await fetch(`${base}/api/projects/${p}/events`, { headers: { accept: 'text/event-stream' } });
    expect(missing.status).toBe(401);

    const ac = new AbortController();
    const ok = await fetch(`${base}/api/projects/${p}/events?token=s3cret`, { headers: { accept: 'text/event-stream' }, signal: ac.signal });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type') ?? '').toContain('text/event-stream');
    ac.abort();
    await ok.body?.cancel().catch(() => undefined);
  });

  it('keeps the file bytes a browser loads without a header open', async () => {
    const p = await newProject('contract-api-token-files');
    process.env.DC_API_TOKEN = 's3cret';

    // raw assets and the files pane's preview are opened by <img>, fonts and sandboxed frames
    const raw = await fetch(`${base}/api/projects/${p}/raw/nope.png`);
    expect(raw.status).not.toBe(401);
    const entry = await fetch(`${base}/api/projects/${p}/entry?path=nope.json`);
    expect(entry.status).not.toBe(401);

    // the JSON API around them is still guarded
    const entries = await fetch(`${base}/api/projects/${p}/entries`);
    expect(entries.status).toBe(401);
  });
});

/**
 * What stays out of this file on purpose, and where it is covered instead. These routes are real parts
 * of `ApiClient`, but their contract cannot be exercised by a route-level test on a machine with no
 * editor window, browser or media tools:
 *
 * - rendering and export (`renderCapabilities`, `renderPdf`, `renderMotion`, `renderedUrl`,
 *   `putSlidePicture`, `writeRuns`, `logExport`) need the machine's Chrome and ffmpeg;
 *   `e2e/export.py`, `e2e/export_image.py` and `e2e/export_menu.py` own them.
 * - `pptxSlides` needs a PowerPoint package: `e2e/pptx.py` and `e2e/pptx_edit.py`.
 * - `delegateMessage` writes into a running stream-json turn: `e2e/chat_interject.py`.
 * - `archive` / `claudeDesign` / `importArchive` move whole projects as zips: `e2e/archive.py` and
 *   `e2e/claude_design.py`.
 * - the launcher's folder and trash routes (`folder`, `browse`, `link`, `openFolder`, `folders`,
 *   `closeFolder`, `references`, `setReferences`, `unlink`, `trashProject`, `trash`, `restoreTrashed`,
 *   `purgeTrashed`) are filesystem moves over a temp disk; `e2e/folders.py` and `e2e/launcher.py`
 *   drive them through the editor.
 * - `entryUrl`, `rawUrl`, `rawBase` and `frameBase` build addresses; `entryUrl`/`rawUrl` are pinned above
 *   by the bytes they serve.
 */

