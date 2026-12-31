import type { Actor, JournalEntry } from './canvas';
import type { ClaudeDesignKind, ClaudeDesignNote } from './claudeDesign';
import type { Conversation } from './conversation';
import type { DsUpdate } from './designSystem';
import type { DocTab } from './docs';
import type { EffectEntry } from './effects';
import type { ProjectKind } from './kinds';
import type { ProjectCard, TrashedProject } from './launcher';
import type { LinkCheck, LinkMode, LinkSource, LinkedPage } from './linkedPage';
import type { PptxDiagnostic, PptxReport } from './pptx';
import type { Turn } from './transcript';
import type { VersionMeta } from './versions';
import type {
  AiConfig,
  AiDraft,
  BrowseResult,
  ClaudeCommandCheck,
  ClaudeEndpointTest,
  DashQueryRequest,
  DashQueryResult,
  DeletedTabGroup,
  DesignSystemChoice,
  FileState,
  FolderGroup,
  FolderInfo,
  GitState,
  Health,
  ImageState,
  PptxAppendPlan,
  Reference,
  ServerEvent,
  Stage,
  StagePlan,
  VersionDetail,
  VersionList,
  VersionRestore,
} from './apiTypes';

/**
 * The backend contract (`.design/suite-architecture.md` §2.4): the addresses as pure string
 * builders, and the shapes as types.
 *
 * The local fs + Hono server is one implementation; the editor depends on this interface, not on
 * Hono or on the filesystem. Replacing the backend means implementing `Transport` again (or a
 * different set of routes), while the request and response shapes below stay. Nothing here opens a
 * connection of its own: the transport does the requests, the editor's `api.ts` builds the client
 * over it, the server answers it, and a test can run the same shapes over a transport in memory.
 *
 * `API_ROUTES` and `projectRoute` return paths relative to the server root (`api/…`), with every
 * argument already encoded; the client prepends its base path. Keeping them here means the editor
 * never writes a path by hand.
 */

const enc = encodeURIComponent;

/** The addresses that do not belong to a project. */
export const API_ROUTES = {
  health: () => 'api/health',
  resolve: (p: string) => `api/resolve/${enc(p)}`,

  aiConfig: () => 'api/ai-config',
  claudeCommandCheck: () => 'api/ai-config/claude-command',
  claudeEndpointTest: () => 'api/ai-config/test-claude',
  claudeEndpoint: () => 'api/ai-config/claude',

  projects: () => 'api/projects',
  folder: (path: string) => `api/folder?path=${enc(path)}`,
  browse: (path: string) => `api/browse?path=${enc(path)}`,
  links: () => 'api/links',
  unlink: (p: string) => `api/links/${enc(p)}`,
  folders: () => 'api/folders',
  folderGroup: (id: string) => `api/folders/${enc(id)}`,
  trash: () => 'api/trash',
  trashItem: (id: string) => `api/trash/${enc(id)}`,
  trashRestore: (id: string) => `api/trash/${enc(id)}/restore`,
  archiveImport: (file: string, projectName?: string) =>
    `api/archive?file=${enc(file)}${projectName === undefined ? '' : `&projectName=${enc(projectName)}`}`,

  renderCapabilities: () => 'api/render',
  pdf: () => 'api/pdf',
} as const;

/**
 * The addresses of one project, all under `api/projects/:p` except the file addresses the client
 * prefixes with the server origin (`rawBase`, `raw`, `rendered`). Two arguments that address the
 * same path only by HTTP method share one builder.
 */
export function projectRoute(p: string) {
  const base = `api/projects/${enc(p)}`;
  return {
    /** PATCH, DELETE: rename/file a project, move it to the trash */
    base,
    duplicate: `${base}/duplicate`,
    imageGen: `${base}/image-gen`,
    references: `${base}/references`,
    /** the whole project as a zip; `full: false` leaves out the journal and installed systems */
    archive: (full = true) => `${base}/archive${full ? '' : '?journal=0&systems=0'}`,
    claudeDesign: `${base}/claude-design`,

    files: `${base}/files`,
    pngWorker: `${base}/png-worker/v1`,
    file: (path: string) => `${base}/file?path=${enc(path)}`,
    fileRemoval: (path: string, baseVersion: string) => `${base}/file?path=${enc(path)}&baseVersion=${enc(baseVersion)}`,

    history: (path: string) => `${base}/history?path=${enc(path)}`,
    historyItem: (path: string, id: string) => `${base}/history/item?path=${enc(path)}&id=${enc(id)}`,
    historyDeleted: `${base}/history/deleted`,
    historyDeletedTab: (path: string) => `${base}/history/deleted?path=${enc(path)}`,
    journal: `${base}/journal`,
    /** one dataset's connector call */
    query: `${base}/query`,

    versions: `${base}/versions`,
    version: (id: string) => `${base}/versions/${enc(id)}`,
    versionRestore: (id: string) => `${base}/versions/${enc(id)}/restore`,

    assets: `${base}/assets`,
    upload: (name: string, dir?: string) => `${base}/assets?name=${enc(name)}${dir ? `&dir=${enc(dir)}` : ''}`,
    removeAsset: (path: string) => `${base}/assets?path=${enc(path)}`,
    uploads: (path: string) => `${base}/uploads?path=${enc(path)}`,
    entries: `${base}/entries`,
    entry: (path: string) => `${base}/entry?path=${enc(path)}`,

    designSystems: `${base}/design-systems`,
    designSystemsCheck: `${base}/design-systems/check`,
    designSystemSource: (namespace: string) => `${base}/design-systems/source?namespace=${enc(namespace)}`,
    designSystem: (namespace: string) => `${base}/design-systems?namespace=${enc(namespace)}`,

    linkSources: `${base}/link-sources`,
    linkPage: `${base}/link-page`,
    linkPoster: `${base}/link-poster`,
    linkCheck: `${base}/link-check`,
    linkRefresh: `${base}/link-refresh`,
    linkUndo: `${base}/link-undo`,
    linkUnlink: `${base}/link-unlink`,

    pptxSlides: (name: string) => `${base}/pptx-slides?name=${enc(name)}`,
    convertMotion: `${base}/convert-motion`,
    effects: (q?: string, scope?: string) => `${base}/effects${q || scope ? `?${[q ? `q=${enc(q)}` : '', scope ? `scope=${enc(scope)}` : ''].filter(Boolean).join('&')}` : ''}`,
    effectsSave: `${base}/effects/save`,
    effectsUse: `${base}/effects/use`,
    convertPage: `${base}/convert-page`,
    copyAssets: `${base}/copy-assets`,

    render: `${base}/render`,
    rendered: (file: string) => `${base}/render/${enc(file)}`,
    exportReport: `${base}/export-report`,
    runs: `${base}/runs`,
    look: (id: string) => `${base}/look/${enc(id)}.png`,

    /** the frame base of a project's pictures; `rev` is the cache-busting key, absent when 0 */
    rawBase: `${base}/raw/`,
    raw: (path: string) => `${base}/raw/${path.split('/').map(enc).join('/')}`,
    frameBase: (rev: number) => `${base}/raw/${rev ? `?v=${rev}` : ''}`,

    delegate: `${base}/delegate`,
    delegateStop: (id: string) => `${base}/delegate/${enc(id)}`,
    delegateMessage: (id: string) => `${base}/delegate/${enc(id)}/message`,
    delegateRespond: (id: string) => `${base}/delegate/${enc(id)}/respond`,
    agentBrief: `${base}/agent/brief`,
    agentLease: `${base}/agent/lease`,
    agentLeaseOf: (id: string) => `${base}/agent/lease/${enc(id)}`,
    transcript: `${base}/transcript`,
    conversation: `${base}/conversation`,

    commit: `${base}/commit`,
    git: `${base}/git`,
    stages: `${base}/git/stages`,
    restoreStage: `${base}/git/restore`,

    events: `${base}/events`,
  } as const;
}

/**
 * How a client proves it may reach a server that asks for a token. Optional throughout: with no
 * token every request is sent exactly as before, and a server that validates nothing ignores it.
 */
export interface ApiAuth {
  /** the bearer token; absent, empty or whitespace sends no header at all */
  token?: string;
}

/**
 * The header a token travels in: `Authorization: Bearer <token>`. No token (or a blank one) adds
 * nothing, so a request with no token is byte for byte what it was before. A server that validates
 * answers a missing or wrong one with HTTP 401 and the stable `unauthorized` code.
 */
export function authHeaders(auth?: ApiAuth | null): Record<string, string> {
  const token = auth?.token?.trim();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * The token in an `Authorization` header, or null: what a server implementing this contract reads.
 * The scheme is case-insensitive and surrounding whitespace is ignored.
 */
export function bearerToken(header: string | null | undefined): string | null {
  const match = /^Bearer[ \t]+(.+)$/i.exec(header?.trim() ?? '');
  return match ? match[1]!.trim() || null : null;
}

/**
 * An address with the token as its `token` query parameter, for the one request that cannot carry
 * a header: `EventSource` takes a URL and nothing else. With no token the address is unchanged, so
 * ordinary traffic keeps its exact URLs; an encoded path (as `projectRoute` builds) is untouched.
 */
export function withTokenQuery(path: string, auth?: ApiAuth | null): string {
  const token = auth?.token?.trim();
  if (!token) return path;
  return `${path}${path.includes('?') ? '&' : '?'}token=${enc(token)}`;
}

/** The shape of a failed request: the HTTP status, the server's stable message key, and the parsed body. */
export interface ApiError {
  /** HTTP status */
  status: number;
  /** a stable message key the server sent (`HttpError`), when it sent one */
  code?: string;
  /** the human-readable message */
  message: string;
  /** the parsed body, for things such as a conflict's current file */
  body?: unknown;
}

/**
 * The one seam between the API client and a server (`.design/suite-architecture.md` §2.4).
 *
 * The editor's `api.ts` implements it over `fetch` and `EventSource`; another backend implements
 * it over its own protocol, and neither `ApiClient` nor a request or response shape changes.
 * Paths are server-relative (`api/…`, every argument already encoded); adding the origin and base
 * path, the editor's headers and its read-only preview guard belong to the implementation.
 *
 * A token, when there is one, is the transport's business too: it sends `Authorization: Bearer
 * <token>` (`authHeaders`) on every request and the same token as `?token=` on the event stream
 * (`withTokenQuery`, since `EventSource` cannot set a header). With no token neither is added.
 */
export interface Transport {
  /** Perform one request, resolving its response whatever the status. */
  call(path: string, init?: RequestInit): Promise<Response>;
  /** Subscribe to one event stream; the returned function closes it. Event data arrives unparsed. */
  events(path: string, onData: (data: string) => void, onStatus: (status: 'open' | 'closed') => void): () => void;
}

/** Read a response as JSON; a failed status throws an `ApiError` carrying the server's key and parsed body. */
export async function readJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error((body as { error?: string }).error ?? res.statusText), {
      status: res.status,
      body,
    }) as ApiError;
  }
  return body as T;
}

/** One JSON request through a transport. */
export async function requestJson<T>(transport: Transport, path: string, init?: RequestInit): Promise<T> {
  return readJson<T>(await transport.call(path, init));
}

/**
 * One versioned write: the new version, or the file as it is now on an HTTP 409 — the optimistic
 * write every backend keeps (`.design/suite-architecture.md` §2.4, invariant 2).
 */
export async function requestWrite<T>(
  transport: Transport,
  path: string,
  init: RequestInit,
): Promise<T | { conflict: FileState | null }> {
  const res = await transport.call(path, init);
  if (res.status === 409) return { conflict: ((await res.json()) as { current: FileState | null }).current };
  return readJson<T>(res);
}

/** Listen to one event stream; data that is not one of our events is ignored. */
export function subscribeEvents(
  transport: Transport,
  path: string,
  on: (e: ServerEvent) => void,
  onStatus: (status: 'open' | 'closed') => void,
): () => void {
  return transport.events(
    path,
    (data) => {
      try {
        on(JSON.parse(data) as ServerEvent);
      } catch {
        // a line that is not one of ours
      }
    },
    onStatus,
  );
}

export type ArchiveImportNote = ClaudeDesignNote
  | { key: 'archiveJournalSkipped' | 'archiveSystemsSkipped'; params?: never }
  | { key: 'archiveFilesSkipped'; params: { count: number } };

/** How a motion render is asked for (the fields `POST …/render` takes). */
interface MotionRenderOptions {
  container?: 'mp4' | 'gif' | 'webm';
  width?: number;
  height?: number;
  fps?: number;
  quality?: string;
  from?: number;
  to?: number;
  cover?: boolean;
  coverFirst?: boolean;
}

/**
 * Every operation the editor performs against a server. Grouped by resource; the grouping and the
 * shapes mirror `apps/server/src/app.ts` and `routes/*`, which are the reference implementation.
 */
export interface ApiClient {
  // ---- discovery
  resolve(p: string): Promise<{ name: string }>;
  health(): Promise<Health>;

  // ---- configuration (keys never leave the server)
  aiConfig(): Promise<AiConfig>;
  saveAiConfig(d: AiDraft): Promise<{ ok: true }>;
  imageState(p: string): Promise<ImageState>;
  setImageState(p: string, enabled: boolean): Promise<ImageState>;
  checkClaudeCommand(command: string): Promise<ClaudeCommandCheck>;
  testClaudeEndpoint(d: AiDraft): Promise<ClaudeEndpointTest>;
  resetClaudeEndpoint(): Promise<{ ok: true }>;

  // ---- projects, folders and the launcher
  projects(): Promise<ProjectCard[]>;
  createProject(
    where: string | { path: string },
    title: string,
    kind?: ProjectKind,
    size?: [number, number],
    opts?: { git?: boolean; look?: string; template?: string },
  ): Promise<{ name: string; gitError?: string }>;
  folder(path: string): Promise<FolderInfo>;
  browse(path: string): Promise<BrowseResult>;
  link(path: string): Promise<{ name: string }>;
  openFolder(path: string): Promise<FolderGroup>;
  folders(): Promise<FolderGroup[]>;
  closeFolder(id: string): Promise<{ ok: true }>;
  references(p: string): Promise<Reference[]>;
  setReferences(p: string, paths: string[]): Promise<Reference[]>;
  unlink(p: string): Promise<{ ok: true }>;
  duplicateProject(p: string, name?: string): Promise<{ name: string }>;
  trashProject(p: string): Promise<{ id: string }>;
  trash(): Promise<TrashedProject[]>;
  restoreTrashed(id: string): Promise<{ name: string }>;
  purgeTrashed(id?: string): Promise<{ ok: true }>;
  archive(p: string, full: boolean): Promise<Blob>;
  claudeDesign(p: string): Promise<{ blob: Blob; notes: ClaudeDesignNote[] }>;
  importArchive(file: File, projectName?: string): Promise<{
    name: string;
    systems: string[];
    claudeDesign?: ClaudeDesignKind | 'docs';
    notes: ArchiveImportNote[];
    pptx?: { report: string; source: string; diagnostics: PptxDiagnostic[]; slides: PptxReport['slides'] };
  }>;
  patchProject(p: string, patch: { title?: string; group?: string }): Promise<{ ok: true }>;

  // ---- project files and their versions
  files(p: string): Promise<{ files: Record<string, FileState> }>;
  put(
    p: string,
    path: string,
    body: { content: string; baseVersion: string | null; actor: Actor; summary?: string; prompt?: string },
  ): Promise<{ version: string } | { conflict: FileState | null }>;
  remove(p: string, path: string, baseVersion: string): Promise<{ ok: true } | { conflict: FileState | null }>;

  // ---- doc tab history
  history(p: string, path: string): Promise<{ id: string; at: string }[]>;
  keepVersion(p: string, path: string): Promise<{ ok: true }>;
  historyItem(p: string, path: string, id: string): Promise<{ content: string }>;
  historyDeleted(p: string): Promise<DeletedTabGroup[]>;
  markTabDeleted(p: string, path: string, meta: { index: number; tabs: DocTab[] }): Promise<{ ok: true }>;
  forgetDeletedTab(p: string, path: string): Promise<{ ok: true }>;

  // ---- journal
  journal(p: string): Promise<JournalEntry[]>;

  // ---- dashboard data
  query(p: string, body: DashQueryRequest): Promise<DashQueryResult>;

  // ---- project-level versions
  versions(p: string): Promise<VersionList>;
  createVersion(p: string, note?: string): Promise<{ version: VersionMeta | null }>;
  versionDetail(p: string, id: string): Promise<VersionDetail>;
  restoreVersion(p: string, id: string): Promise<VersionRestore>;

  // ---- assets, uploads and the files pane
  /** `created` (uploads/ only): this upload wrote the file, rather than finding the same bytes there */
  upload(p: string, file: File, dir?: string): Promise<{ path: string; size: number; type: string; created?: boolean }>;
  /** take back an attachment uploaded for a request and never sent; `removed` is false for anything else (sent, or there before) */
  discardUpload(p: string, path: string): Promise<{ removed: boolean }>;
  keepUpload(p: string, path: string, bytes: Uint8Array): Promise<{ path: string; size: number }>;
  assets(p: string): Promise<{ path: string; size: number }[]>;
  entries(p: string): Promise<{ entries: { path: string; size: number; mtime: number }[] }>;
  entryUrl(p: string, path: string): string;
  entryBytes(p: string, path: string): Promise<ArrayBuffer>;
  removeAsset(p: string, path: string): Promise<{ ok: true }>;

  // ---- design systems
  installDs(p: string, source: DesignSystemChoice): Promise<{ record: unknown; fonts: string[] }>;
  dsCheck(p: string): Promise<{ systems: DsUpdate[] }>;
  dsSource(p: string, namespace: string): Promise<{
    tokens: string;
    version: string;
    title: string;
    artifact: string;
    source: DesignSystemChoice;
    state: DsUpdate['state'];
  }>;
  uninstallDs(p: string, namespace: string): Promise<{ ok: true }>;

  // ---- linked pages
  linkSources(p: string): Promise<{ sources: LinkSource[] }>;
  linkPage(p: string, from: string, page: string, mode?: LinkMode): Promise<{ record: LinkedPage; size: [number, number] | null; title: string }>;
  linkPoster(p: string, path: string): Promise<{ poster: string; size: [number, number] | null }>;
  linkCheck(p: string): Promise<{ links: LinkCheck[] }>;
  linkRefresh(p: string, path: string): Promise<{ record: LinkedPage; changed: boolean; size: [number, number] | null }>;
  linkUndo(p: string, path: string): Promise<{ record: LinkedPage }>;
  linkUnlink(p: string, path: string): Promise<{ record: LinkedPage }>;

  // ---- conversions
  pptxSlides(p: string, bytes: Uint8Array, name: string): Promise<PptxAppendPlan>;
  /** A motion piece's effects: the project's own and the person's (`scope` project | mine | all), searched by `q`, and the project's copies that are behind. */
  effects(p: string, q?: string, scope?: 'project' | 'mine' | 'all'): Promise<{ effects: (EffectEntry & { scope: 'project' | 'mine' })[]; updates: { name: string; have: number; latest: number }[] }>;
  /** "Save to my effects": copy one of the project's effects into the person's folder. */
  effectSave(p: string, name: string): Promise<{ ok: true; name: string; version?: number }>;
  /** Copy one of the person's effects into the project. */
  effectUse(p: string, name: string): Promise<{ ok: true; name: string; version?: number }>;
  convertMotion(p: string, name?: string): Promise<{ name: string; scenes: number; skipped: number; report: string }>;
  convertPage(
    p: string,
    body: { page: string; to: 'slides' | 'motion' | 'design'; name?: string },
  ): Promise<{ name: string; kind: 'slides' | 'motion' | 'design'; id: string; title: string; losses: number; report: string }>;
  copyAssets(p: string, from: string, paths: string[]): Promise<{ copied: string[]; missing: string[] }>;

  // ---- rendering and export (server-side Chrome, ffmpeg and PDF)
  renderCapabilities(): Promise<{ chrome: boolean; ffmpeg: boolean }>;
  renderPdf(html: string, paper: 'page' | 'a4', signal?: AbortSignal): Promise<Blob>;
  renderMotion(
    p: string,
    format: string,
    opts: MotionRenderOptions,
    onProgress: (done: number, total: number) => void,
    signal: AbortSignal,
  ): Promise<{ file: string; report: unknown }>;
  logExport(p: string, report: unknown, why?: string): void;
  renderedUrl(p: string, file: string): string;
  /** A server-rendered file's bytes, through the transport so the request carries the client's token. */
  renderedBlob(p: string, file: string, signal?: AbortSignal): Promise<Blob>;
  writeRuns(p: string, report: unknown): Promise<{ ok: true }>;
  putSlidePicture(p: string, id: string, png: Blob): Promise<{ ok: true; path: string }>;

  // ---- raw file addresses
  rawBase(p: string): string;
  rawUrl(p: string, path: string): string;
  frameBase(p: string, rev: number): string;

  // ---- Claude Code
  delegate(p: string, body: unknown): Promise<{ id: string }>;
  transcript(p: string): Promise<Turn[]>;
  conversation(p: string): Promise<Conversation | null>;
  /** forget the project's Claude Code conversation: the next request starts fresh, its turns stay in the record */
  forgetConversation(p: string): Promise<{ ok: boolean }>;
  stopDelegate(p: string, id: string): Promise<{ ok: boolean }>;
  delegateMessage(p: string, id: string, text: string): Promise<{ ok: true; state: 'sent' | 'queued' }>;
  /** answer a request the agent made in a running turn (.design/agent-host-integration.md) */
  respondDelegate(p: string, id: string, requestId: string, decision: { allow: boolean; scope?: 'once' | 'run'; message?: string; answer?: string }): Promise<{ ok: true }>;

  // ---- git and stages
  commit(p: string, message: string, init?: boolean): Promise<{ ok: boolean; output: string }>;
  git(p: string): Promise<GitState>;
  stages(p: string): Promise<{ repo: boolean; stages: Stage[] }>;
  restoreStage(p: string, stage: string, dry?: boolean): Promise<StagePlan>;

  // ---- the project event stream
  events(p: string, on: (e: ServerEvent) => void, onStatus: (s: 'open' | 'closed') => void): () => void;
}

/** A run's event, in the shape of the server's `delegate` event (start, progress, end; requests and answers). */
export type DelegateEvent = Extract<ServerEvent, { type: 'delegate' }>;

/**
 * The agent's conversation as the editor speaks to it (.design/agent-host-integration.md §6.5): the
 * built-in server's routes, or a host's own session (its threads, its runner, its channels) behind the
 * same calls. A host session gets the request as the editor writes it (the words, the pointed element,
 * attachments) and answers with turns in the transcript's shape; it never needs the server's runner.
 */
export interface AgentSessionApi extends Pick<ApiClient, 'delegate' | 'delegateMessage' | 'respondDelegate' | 'stopDelegate' | 'transcript' | 'conversation' | 'forgetConversation'> {
  /** The session's run events for the project; returns an unsubscribe. Without it the editor reads them from the project's event stream. */
  subscribe?(p: string, on: (e: DelegateEvent) => void): () => void;
}
