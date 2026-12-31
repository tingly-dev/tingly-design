import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * A host's own agent (.design/agent-host-integration.md §6.3–6.4): it asks for the brief a built-in
 * run would get, holds the project with a lease while it works, and the editor answers the agent's
 * requests. Over the server's routes.
 */

const REPO = resolve(__dirname, '../../..');
let root: string;
let app: (typeof import('../src/app'))['app'];

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'agent-host-'));
  await cp(join(REPO, 'projects/tingly-box-console-canvas'), join(root, 'demo'), { recursive: true });
  process.env.DC_PROJECTS = root;
  ({ app } = await import('../src/app'));
});
afterAll(() => rm(root, { recursive: true, force: true }));

const call = async (method: string, path: string, body?: unknown) => {
  const r = await app.request(path, { method, headers: { 'content-type': 'application/json', 'x-dc-lang': 'en' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
const P = '/api/projects/demo';

describe('a host agent', () => {
  it('gets the brief a built-in run would get, without this server\'s scripts or command line', async () => {
    const r = await call('POST', `${P}/agent/brief`, { prompt: 'Make the title bigger', file: 'Main.dc.html' });
    expect(r.status).toBe(200);
    const b = r.body as { prompt: string; systemPrompt: string; allowedTools: string[]; tools: string[]; permissionMode: string; scope: { read: string[]; write: string[] }; addDirs: string[]; dir: string };
    expect(b.prompt).toMatch(/^Canvas folder: .*demo\//);
    expect(b.prompt).toContain('The person is looking at the artboard');
    expect(b.prompt).toContain('Project settings now');
    expect(b.prompt.endsWith('Request: Make the title bigger')).toBe(true);
    expect(b.prompt).not.toContain('New projects.');
    expect(b.systemPrompt).toContain(join(REPO, '.claude/skills/dc-canvas/SKILL.md'));
    expect(b.systemPrompt).toContain('This build has no tingly-design command line');
    // the file boundary a host keeps (.design/agent-scope.md): edits only in the project, nothing bare
    // (the project folder as given first, then as it really is when a link leads there)
    expect(b.allowedTools[0]).toBe(`Edit(/${b.dir.replace(/\/$/, '')}/**)`);
    expect(b.allowedTools.filter((t) => !['WebFetch', 'WebSearch'].includes(t)).every((t) => /^Edit\(\/\/.+\/\*\*\)$/.test(t))).toBe(true);
    expect(b.tools).toEqual(['default']);
    expect(b.permissionMode).toBe('default');
    expect(b.scope.write[0]).toBe(b.dir.replace(/\/$/, ''));
    expect(b.scope.read).toEqual(b.addDirs);
    expect(b.addDirs).toEqual([join(REPO, '.claude/skills')]);
    expect((await call('POST', `${P}/agent/brief`, { prompt: ' ' })).status).toBe(400);
  });

  it('holds the project with a lease: one at a time, the built-in run and outside edits wait, renewed and released', async () => {
    const a = await call('POST', `${P}/agent/lease`, { participant: { id: 'tb', name: 'Tingly Box' }, ttlMs: 60_000 });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ participant: { id: 'tb', name: 'Tingly Box' } });
    const id = a.body.id as string;
    expect((await call('POST', `${P}/agent/lease`, {})).status).toBe(409);
    const busy = await call('POST', `${P}/delegate`, { prompt: 'x' });
    // without a claude on this machine the route answers 501 first; with one, the lease refuses it
    expect([409, 501]).toContain(busy.status);
    const { activeDelegates } = await import('../src/delegate');
    expect(activeDelegates.has('demo')).toBe(true);
    const renewed = await call('POST', `${P}/agent/lease/${id}`, { ttlMs: 120_000 });
    expect(renewed.status).toBe(200);
    expect(renewed.body.expiresAt as number).toBeGreaterThan(a.body.expiresAt as number);
    expect((await call('DELETE', `${P}/agent/lease/${id}`)).body).toEqual({ ok: true });
    expect((await call('DELETE', `${P}/agent/lease/${id}`)).status).toBe(404);
    expect((await call('POST', `${P}/agent/lease/${id}`, {})).status).toBe(404);
    expect((await call('POST', `${P}/agent/lease`, {})).status).toBe(200);
  });

  it('a lease runs out when not renewed', async () => {
    const { giveBackLease, leaseHeld, takeLease } = await import('../src/delegate');
    const held = takeLease('other', { id: 'h' }, 1000);
    expect(held).not.toBeNull();
    expect(leaseHeld('other')).toBe(true);
    await new Promise((r) => setTimeout(r, 1100));
    expect(leaseHeld('other')).toBe(false);
    expect(giveBackLease('other', held!.id)).toBe(false);
  });

  it('answers only a request that still waits', async () => {
    const r = await call('POST', `${P}/delegate/nope/respond`, { requestId: 'q1', allow: true });
    expect(r.status).toBe(404);
    expect((await call('POST', `${P}/delegate/nope/respond`, { allow: true })).status).toBe(400);
  });
});
