import { createApi } from '@dc/api-client';
import type { ApiAuth, Transport } from '@dc/core';
import { authHeaders, withTokenQuery } from '@dc/core';
import { at, SERVER } from './base';
import { currentLanguage, t } from './i18n';
import { previewReadOnly } from './preview';

/** This window, as the server stamps the files it saves: the other windows show where it worked (`.design/live-pointers.md`). */
export const CLIENT_ID = Math.random().toString(36).slice(2, 10);

/** Requests a read-only preview still makes: drawing the work out, and checks that answer without writing. */
const PREVIEW_ALLOWED = [
  /^api\/pdf$/,
  /^api\/projects\/[^/]+\/render$/,
  /^api\/projects\/[^/]+\/export-report$/,
  /^api\/projects\/[^/]+\/design-systems\/check$/,
  /^api\/projects\/[^/]+\/link-check$/,
  /^api\/ai-config\/claude-command$/,
  /^api\/ai-config\/test-claude$/,
];

function previewBlocks(path: string, init: RequestInit): boolean {
  if (!previewReadOnly()) return false;
  const method = (init.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return false;
  const bare = path.split('?')[0];
  return !PREVIEW_ALLOWED.some((re) => re.test(bare));
}

/** What the browser transport is configured with: a token, or where to read one for each request. */
export interface BrowserTransportOptions extends ApiAuth {
  /** read for every request, so a host may set the token after the client is built; `token` wins when both are present */
  tokenSource?: () => string | undefined;
}

/**
 * The browser's `Transport` (`.design/suite-architecture.md` §2.4): `fetch`, telling the server the
 * language on screen (it answers errors and writes starter copy in it) and which window asks, and
 * `EventSource` for the project stream. A kind preview reads its project and nothing else: the
 * work's own outputs and checks pass, any write does not (§2.3).
 *
 * With a token, every request carries `Authorization: Bearer <token>` and the event stream carries
 * the same token as `?token=` (EventSource cannot set a header). No token: neither is added, so
 * requests and addresses are exactly what they were before the contract had one.
 */
export function browserTransport(options: BrowserTransportOptions = {}): Transport {
  const token = (): string | undefined => options.token?.trim() || options.tokenSource?.()?.trim() || undefined;
  return {
    call(path, init = {}) {
      if (previewBlocks(path, init)) {
        return Promise.reject(Object.assign(new Error(t('app.preview.readOnly')), { status: 403, code: 'preview-readonly' }));
      }
      const headers = new Headers(init.headers);
      headers.set('x-dc-lang', currentLanguage());
      headers.set('x-dc-client', CLIENT_ID);
      for (const [name, value] of Object.entries(authHeaders({ token: token() }))) headers.set(name, value);
      return fetch(at(path), { ...init, headers });
    },
    events(path, onData, onStatus) {
      const es = new EventSource(at(withTokenQuery(path, { token: token() })));
      es.onopen = () => onStatus('open');
      es.onerror = () => onStatus('closed');
      es.onmessage = (m) => onData(m.data);
      return () => es.close();
    },
  };
}

export type {
  AiConfig, AiDraft, BrowseResult, ClaudeCommandCheck, ClaudeEndpointTest, ClaudeFoundSource, DeletedTabGroup,
  DesignSystemChoice, FileState, FolderGroup, FolderInfo, GitState, Health, ImageState, PptxAppendPlan, Reference,
  ServerEvent, Stage, StageFile, StagePlan, VersionDetail,
} from '@dc/core';

/**
 * Where this window's API token comes from: a host embedding the editor (or a build of its own)
 * may set `apiAuth.token` before its first request. None by default, so nothing is sent and every
 * address and request stays exactly as it was.
 */
export const apiAuth: ApiAuth = {};

/** The client this window uses: the contract client over the browser's transport, reading the token above. */
export const api = createApi(browserTransport({ tokenSource: () => apiAuth.token }), SERVER);
