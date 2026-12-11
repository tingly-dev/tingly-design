import type { Actor, JournalEntry } from './canvas';
import type { ClaudeDesignKind, ClaudeDesignNote } from './claudeDesign';
import type { Conversation } from './conversation';
import type { DsUpdate } from './designSystem';
import type { DocTab } from './docs';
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
 * The backend contract, as types (`.design/suite-architecture.md` §2.4).
 *
 * The local fs + Hono server is one implementation; the editor depends on this interface, not on
 * Hono or on the filesystem. Replacing the backend means implementing `ApiClient` again (over
 * another transport or another set of routes), while the request and response shapes below stay.
 * Nothing here performs a request: the editor's `api.ts` implements the interface, the server
 * answers it, and a contract test can run both against the same shapes.
 */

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

/** How a motion render is asked for (the fields `POST …/render` takes). */
interface MotionRenderOptions {
  container?: 'mp4' | 'gif';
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
  trashProject(p: string): Promise<{ id: string }>;
  trash(): Promise<TrashedProject[]>;
  restoreTrashed(id: string): Promise<{ name: string }>;
  purgeTrashed(id?: string): Promise<{ ok: true }>;
  archive(p: string, full: boolean): Promise<Blob>;
  claudeDesign(p: string): Promise<{ blob: Blob; notes: ClaudeDesignNote[] }>;
  importArchive(file: File): Promise<{
    name: string;
    systems: string[];
    claudeDesign?: ClaudeDesignKind | 'docs';
    notes: ClaudeDesignNote[];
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

  // ---- project-level versions
  versions(p: string): Promise<VersionList>;
  createVersion(p: string, note?: string): Promise<{ version: VersionMeta | null }>;
  versionDetail(p: string, id: string): Promise<VersionDetail>;
  restoreVersion(p: string, id: string): Promise<VersionRestore>;

  // ---- assets, uploads and the files pane
  upload(p: string, file: File, dir?: string): Promise<{ path: string; size: number; type: string }>;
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
  forgetConversation(p: string): Promise<{ ok: boolean }>;
  stopDelegate(p: string, id: string): Promise<{ ok: boolean }>;
  delegateMessage(p: string, id: string, text: string): Promise<{ ok: true; state: 'sent' | 'queued' }>;

  // ---- git and stages
  commit(p: string, message: string, init?: boolean): Promise<{ ok: boolean; output: string }>;
  git(p: string): Promise<GitState>;
  stages(p: string): Promise<{ repo: boolean; stages: Stage[] }>;
  restoreStage(p: string, stage: string, dry?: boolean): Promise<StagePlan>;

  // ---- the project event stream
  events(p: string, on: (e: ServerEvent) => void, onStatus: (s: 'open' | 'closed') => void): () => void;
}
