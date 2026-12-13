import { authHeaders, withTokenQuery, type ApiClient } from '@dc/core';
import { createApi } from './api';

export interface DesignClientOptions {
  /** HTTP(S) deployment root including any mount prefix, before /api. */
  baseUrl: string;
  /** Bearer for fetch, query token for EventSource only. Never added to asset URLs. */
  token?: string;
}

export interface DesignClient extends ApiClient {
  readonly baseUrl: string;
  readonly clientId: string;
}

/** One transport per host instance; no editor globals or shared credentials. */
export function createDesignClient({ baseUrl, token }: DesignClientOptions): DesignClient {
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
  return Object.assign(api, { baseUrl: server, clientId });
}
