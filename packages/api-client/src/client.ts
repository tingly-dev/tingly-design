import { authHeaders, withTokenQuery, projectRoute, type PngWorker, type ApiClient } from '@dc/core';
import { createApi } from './api';

export interface DesignClientOptions {
  /** HTTP(S) deployment root including any mount prefix, before /api. */
  baseUrl: string;
  /** Bearer for fetch, query token for EventSource only. Never added to asset URLs. */
  token?: string;
  /** Explicit single-project worker grant, provisioned by a trusted host, not an API token. */
  pngWorker?: { project: string; key: string };
}

export interface DesignClient extends ApiClient {
  readonly pngWorker?: PngWorker;
  readonly baseUrl: string;
  readonly clientId: string;
}

/** One transport per host instance; no editor globals or shared credentials. */
export function createDesignClient({ baseUrl, token, pngWorker }: DesignClientOptions): DesignClient {
  const root = new URL(baseUrl, globalThis.location?.origin);
  if (!/^https?:$/.test(root.protocol) || root.username || root.password || /[?#]/.test(root.href)) {
    throw new TypeError('Expected an HTTP(S) deployment root without credentials, query or fragment');
  }
  const server = root.href.replace(/\/+$/, '');
  const clientId = Math.random().toString(36).slice(2, 10);
  const api = createApi({
    call(path, init) {
      const headers = new Headers(init?.headers);
      headers.set('x-dc-client', clientId);
      for (const [name, value] of Object.entries(authHeaders({ token }))) headers.set(name, value);
      return fetch(`${server}/${path}`, { ...init, headers });
    },
    events(path, onData, onStatus) {
      const stream = new EventSource(`${server}/${withTokenQuery(path, { token })}`);
      stream.onopen = () => onStatus('open');
      stream.onerror = () => onStatus('closed');
      stream.onmessage = (message) => onData(message.data);
      return () => stream.close();
    },
  }, server);
  const client = Object.assign(api, { baseUrl: server, clientId });
  if (!pngWorker) return client;
  const { project, key } = pngWorker;
  if (!project || key.length < 32 || key === token || (root.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(root.hostname))) throw new TypeError('Invalid PNG worker grant');
  const url = `${server}/${projectRoute(project).pngWorker}`;
  const send = async (route: 'next' | 'reply', signal: AbortSignal, headers: Record<string, string>, body?: Blob) => {
    const res = await fetch(`${url}/${route}`, { method: 'POST', redirect: 'error', signal, body,
      headers: { ...authHeaders({ token }), 'x-dc-png-key': key, ...headers } });
    if (!res.ok) throw Object.assign(new Error('PNG worker unavailable'), { status: res.status });
    return res;
  };
  const worker: PngWorker = {
    project,
    async next(signal) {
      const res = await send('next', signal, {});
      return res.status === 204 ? null : res.json();
    },
    async reply(id, result, signal) {
      const headers: Record<string, string> = { 'x-dc-png-id': id };
      if (typeof result === 'string') headers['x-dc-png-error'] = result;
      await send('reply', signal, headers, typeof result === 'string' ? undefined : result);
    },
  };
  return Object.assign(client, { pngWorker: worker });
}
