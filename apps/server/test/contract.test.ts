import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FileState, Health, JournalEntry, ProjectCard, Turn } from '@dc/core';

/**
 * The backend contract, exercised as HTTP against the reference implementation
 * (`.design/suite-architecture.md` §2.4 and §3 phase 5). These tests import no server module: they
 * start the real server on port 0 and speak to it the way the editor does, so a second backend can
 * be held to the same checks by pointing them at its address.
 *
 * What is pinned here: discovery (protocol and basePath), projects (list and create, including the
 * error body), files (the optimistic baseVersion and its 409 with the current content), the event
 * stream and journal (the ServerEvent and JournalEntry shapes), and Claude Code delegation end to
 * end with a fake `claude` executable (no model, no sign-in).
 *
 * The server reads DC_PROJECTS, DC_CONFIG, DC_CLAUDE_COMMAND and DC_BASE_PATH once, when it is
 * imported, so they are set before the dynamic import in `beforeAll`.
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

/** A request against the running server; `base` has no trailing slash. */
function http(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
}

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

  process.env.DC_PROJECTS = projectsDir;
  process.env.DC_CONFIG = join(root, 'ai.json');
  process.env.DC_BASE_PATH = '';
  process.env.DC_LOG_LEVEL = 'silent';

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
  await rm(root, { recursive: true, force: true });
  delete process.env.DC_PROJECTS;
  delete process.env.DC_CONFIG;
  delete process.env.DC_BASE_PATH;
  delete process.env.DC_LOG_LEVEL;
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
    expect(turn.steps.some((s) => 'say' in s && s.say === 'Contract test answer')).toBe(true);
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
