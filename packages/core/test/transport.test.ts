import { describe, expect, it } from 'vitest';
import {
  API_ROUTES,
  authHeaders,
  projectRoute,
  requestJson,
  requestWrite,
  subscribeEvents,
  type FileState,
  type Health,
  type ServerEvent,
  type Transport,
} from '../src';

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

/**
 * The seam's second implementation (`.design/suite-architecture.md` §2.4): instead of `fetch` and
 * `EventSource`, a table of routes answered from memory and an event stream held by hand. Nothing
 * below imports the editor, so the same calls the client makes run with no server at all.
 */
function memory(routes: Record<string, (init: RequestInit) => Response> = {}) {
  const calls: { path: string; init: RequestInit }[] = [];
  const eventPaths: string[] = [];
  let stream: { onData: (data: string) => void; onStatus: (status: 'open' | 'closed') => void } | null = null;
  let closes = 0;

  const transport: Transport = {
    async call(path, init = {}) {
      calls.push({ path, init });
      const route = routes[path];
      return route ? route(init) : new Response('no such route', { status: 404 });
    },
    events(path, onData, onStatus) {
      eventPaths.push(path);
      stream = { onData, onStatus };
      onStatus('open');
      return () => {
        closes += 1;
      };
    },
  };

  return {
    transport,
    calls,
    eventPaths,
    emit(event: ServerEvent) {
      stream!.onData(JSON.stringify(event));
    },
    emitRaw(data: string) {
      stream!.onData(data);
    },
    status(status: 'open' | 'closed') {
      stream!.onStatus(status);
    },
    get closes() {
      return closes;
    },
  };
}

describe('a transport in memory', () => {
  it('answers health at the contract path, with no origin or base prepended', async () => {
    const health: Health = { ok: true, claudeCli: true, projectsDir: '~/projects' };
    const m = memory({ [API_ROUTES.health()]: () => json(health) });

    await expect(requestJson<Health>(m.transport, API_ROUTES.health())).resolves.toEqual(health);
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0]!.path).toBe('api/health');
    expect(m.calls[0]!.init.method).toBeUndefined();
  });

  it("reads a project's files", async () => {
    const files = { files: { 'deck.json': { content: '{}', version: 'v1' } } };
    const m = memory({ [projectRoute('proj').files]: () => json(files) });

    await expect(requestJson(m.transport, projectRoute('proj').files)).resolves.toEqual(files);
    expect(m.calls[0]!.path).toBe('api/projects/proj/files');
  });

  it('carries a token as an Authorization header, and no header when there is none', async () => {
    const withToken = memory({ [API_ROUTES.health()]: () => json({ ok: true }) });
    await requestJson(withToken.transport, API_ROUTES.health(), { headers: authHeaders({ token: 's3cret' }) });
    expect(new Headers(withToken.calls[0]!.init.headers).get('authorization')).toBe('Bearer s3cret');

    const withoutToken = memory({ [API_ROUTES.health()]: () => json({ ok: true }) });
    await requestJson(withoutToken.transport, API_ROUTES.health(), { headers: authHeaders({}) });
    expect(new Headers(withoutToken.calls[0]!.init.headers).has('authorization')).toBe(false);
  });

  it('writes a file with a versioned PUT and reads the new version', async () => {
    const body = { content: '<section></section>', baseVersion: 'v1', actor: 'human' as const };
    const m = memory({ [projectRoute('proj').file('slides/one.html')]: () => json({ version: 'v2' }) });

    const answer = await requestWrite<{ version: string }>(m.transport, projectRoute('proj').file('slides/one.html'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

    expect(answer).toEqual({ version: 'v2' });
    expect(m.calls[0]!.path).toBe('api/projects/proj/file?path=slides%2Fone.html');
    expect(m.calls[0]!.init.method).toBe('PUT');
    expect(JSON.parse(m.calls[0]!.init.body as string)).toEqual(body);
  });

  it('reads a 409 as the file as it is now, and any other failure as an ApiError', async () => {
    const current: FileState = { content: 'theirs', version: 'v9' };
    const path = projectRoute('proj').file('slides/one.html');
    const m = memory({ [path]: () => json({ current }, 409) });

    await expect(requestWrite(m.transport, path, { method: 'PUT', body: '{}' })).resolves.toEqual({ conflict: current });

    const failing = memory({ [API_ROUTES.health()]: () => json({ error: 'server.unavailable' }, 503) });
    await expect(requestJson(failing.transport, API_ROUTES.health())).rejects.toMatchObject({
      status: 503,
      message: 'server.unavailable',
      body: { error: 'server.unavailable' },
    });
  });

  it('receives project events, ignores data that is not one, and closes the stream', () => {
    const m = memory();
    const events: ServerEvent[] = [];
    const statuses: ('open' | 'closed')[] = [];

    const close = subscribeEvents(
      m.transport,
      projectRoute('proj').events,
      (e) => events.push(e),
      (s) => statuses.push(s),
    );

    expect(m.eventPaths).toEqual(['api/projects/proj/events']);
    expect(statuses).toEqual(['open']);

    m.emit({ type: 'assets', path: 'uploads/x.png' });
    m.emitRaw('not one of ours');
    m.status('closed');

    expect(events).toEqual([{ type: 'assets', path: 'uploads/x.png' }]);
    expect(statuses).toEqual(['open', 'closed']);

    close();
    expect(m.closes).toBe(1);
  });
});
