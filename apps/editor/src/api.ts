import { createApi } from '@dc/api-client';
import type { Transport } from '@dc/core';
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

/**
 * The browser's `Transport` (`.design/suite-architecture.md` §2.4): `fetch`, telling the server the
 * language on screen (it answers errors and writes starter copy in it) and which window asks, and
 * `EventSource` for the project stream. A kind preview reads its project and nothing else: the
 * work's own outputs and checks pass, any write does not (§2.3).
 */
export function browserTransport(): Transport {
  return {
    call(path, init = {}) {
      if (previewBlocks(path, init)) {
        return Promise.reject(Object.assign(new Error(t('app.preview.readOnly')), { status: 403, code: 'preview-readonly' }));
      }
      const headers = new Headers(init.headers);
      headers.set('x-dc-lang', currentLanguage());
      headers.set('x-dc-client', CLIENT_ID);
      return fetch(at(path), { ...init, headers });
    },
    events(path, onData, onStatus) {
      const es = new EventSource(at(path));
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

/** The client this window uses: the contract client over the browser's transport. */
export const api = createApi(browserTransport(), SERVER);
