import { isWithheld, legacyBackend, supports } from './sdk/runtime';
import { createApi } from '@dc/api-client';
import type { ApiAuth, ApiClient, Transport } from '@dc/core';
import { authHeaders, withTokenQuery } from '@dc/core';
import { at, SERVER } from './base';
import { currentLanguage, t } from './i18n';
import { previewReadOnly } from './preview';
import { wordError } from './serverError';

/** This window, as the server stamps the files it saves: the other windows show where it worked (`.design/live-pointers.md`). */
export let CLIENT_ID = Math.random().toString(36).slice(2, 10);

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
export let api: ApiClient = gated(createApi(browserTransport({ tokenSource: () => apiAuth.token }), SERVER));

/** An explicit backend capability set is an allowlist, including for commands invoked by key. */
export function canCallApi(method: keyof ApiClient): boolean {
  if (isWithheld(method)) return false;
  if (method === 'importArchive') return !previewReadOnly() && supports(method);
  if (method === 'duplicateProject') return supports(method);
  if (legacyBackend()) return true;
  switch (method) {
    case 'health': case 'files': case 'rawBase': case 'rawUrl': case 'frameBase': case 'entryUrl': case 'renderedUrl': return true;
    case 'put': case 'remove': return supports('write');
    case 'events': return supports('events');
    case 'projects': case 'resolve': return supports('projects');
    case 'journal': return supports('journal');
    case 'createProject': case 'trashProject': case 'restoreTrashed': case 'upload': case 'keepUpload': case 'discardUpload':
      return supports(method) && supports('write');
    case 'patchProject': return supports('renameProject') && supports('write');
    case 'trash': return supports('trash');
    case 'entries': case 'entryBytes': return supports('entries');
    case 'assets': return supports('assetList');
    case 'history': case 'versions': case 'versionDetail': case 'historyItem': case 'historyDeleted': return supports('history');
    case 'git': case 'stages': return supports('git');
    case 'commit': case 'restoreStage': return supports('git') && supports('write');
    case 'keepVersion': case 'markTabDeleted': case 'forgetDeletedTab': case 'createVersion': case 'restoreVersion': return supports('history') && supports('write');
    case 'archive': return supports('archive') || supports('archiveFull');
    case 'logExport': return supports('export');
    case 'query': return supports('query');
    case 'effects': return supports('motionEffects');
    case 'effectSave': case 'effectUse': return supports('motionEffects') && supports('write');
    case 'convertMotion': return supports('convertMotion') && supports('write');
    case 'dsCheck': case 'dsSource': return supports('designSystems');
    case 'installDs': case 'uninstallDs': return supports('designSystems') && supports('write');
    case 'renderCapabilities': case 'renderPdf': case 'renderMotion': case 'renderedBlob': return supports('export');
    case 'claudeDesign': return supports('claudeDesign');
    case 'linkSources': case 'linkCheck': return supports('linkedPages');
    case 'linkPage': case 'linkPoster': case 'linkRefresh': case 'linkUndo': case 'linkUnlink': return supports('linkedPages') && supports('write');
    case 'conversation': case 'transcript': case 'imageState': case 'references': case 'aiConfig': return supports('agent');
    case 'delegate': case 'delegateMessage': case 'respondDelegate': case 'stopDelegate': case 'forgetConversation': case 'setImageState': return supports('agent') && supports('write');
    // a backend saves references only when it says so (Go with an agent, Node always): no entry that must fail
    case 'setReferences': return supports('agent') && supports('write') && supports('references');
    default: return false;
  }
}

export function bindClient(client: ApiClient & { readonly clientId?: string }): () => void {
  const previous = api;
  const id = CLIENT_ID;
  CLIENT_ID = client.clientId ?? id;
  api = gated(client);
  return () => { api = previous; CLIENT_ID = id; };
}

function gated(client: ApiClient): ApiClient {
  return new Proxy(client, {
    get(target, key) {
      if (key === 'logExport' && !supports('export')) return () => {};
      // Gate the actual variant at invocation, including callers outside the menu.
      if (key === 'archive') return (name: string, full: boolean) =>
        supports(full === false ? 'archive' : 'archiveFull')
          ? target.archive(name, full) : Promise.reject(new Error(t('app.preview.readOnly')));
      if (typeof key === 'string' && !canCallApi(key as keyof ApiClient)) return () => Promise.reject(new Error(t('app.preview.readOnly')));
      if (!legacyBackend() && key === 'patchProject') return (name: string, patch: { title?: string }) =>
        typeof patch.title === 'string' && Object.keys(patch).length === 1
          ? target.patchProject(name, patch) : Promise.reject(new Error(t('app.preview.readOnly')));
      if (!legacyBackend() && key === 'createProject') return (...args: Parameters<ApiClient['createProject']>) => {
        const [where, , , , options] = args;
        if (typeof where !== 'string' || options?.git || options?.look || (options?.template && !supports('templates')))
          return Promise.reject(new Error(t('app.preview.readOnly')));
        return target.createProject(...args);
      };
      const value = Reflect.get(target, key);
      // a refusal sent as a bare code (Go) is said in the editor's words (serverError.ts)
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const out = (value as (...a: unknown[]) => unknown).apply(target, args);
        return out instanceof Promise ? out.catch((e: unknown) => Promise.reject(wordError(e, (key, params) => String(t(key as never, params as never))))) : out;
      };
    },
  });
}
