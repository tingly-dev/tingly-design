import type { AiResolved, AiSaved, KeyFrom, Actor, AgentStep, ClaudeDesignKind, ClaudeDesignNote, DsUpdate, PptxDiagnostic, PptxReport, Turn, LinkCheck, LinkMode, LinkSource, LinkedPage, Conversation, JournalEntry, ModelMessage, ProjectCard, ProjectKind, TrashedProject, DocTab, Participant, PointerTarget, VersionFileDiff, VersionMeta } from '@dc/core';
import type { ExportReport } from '@dc/export/timing';
import { at, SERVER } from './base';
import { currentLanguage } from './i18n';

/** A PPTX converted for the open deck: the slides as sources, their media as base64 uploads,
 * the presentation's page shape, and the conversion diagnostics. Nothing has been written. */
export interface PptxAppendPlan {
  ok: true;
  id: string;
  size: [number, number];
  slides: { id: string; source: string }[];
  files: Record<string, string>;
  diagnostics: PptxDiagnostic[];
}

/** A project folder, or an immutable built-in template; the two cannot collide. */
export type DesignSystemChoice = string | { look: string };

/** A tab a delete took out of a doc: the tab and its subtabs as the index held them, and where they sat. */
export interface DeletedTabGroup {
  id: string;
  title: string;
  at: string;
  index: number;
  tabs: DocTab[];
}

/** This window, as the server stamps the files it saves: the other windows show where it worked (`.design/live-pointers.md`). */
export const CLIENT_ID = Math.random().toString(36).slice(2, 10);

/** fetch, telling the server the language on screen (it answers errors and writes starter copy in it) and which window asks. */
function call(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('x-dc-lang', currentLanguage());
  headers.set('x-dc-client', CLIENT_ID);
  return fetch(url, { ...init, headers });
}

export interface FileState {
  content: string;
  version: string;
}

export interface GitState {
  /** the repository holding the project's folder (`~/…`), or null when it is in none */
  repo: string | null;
  /** the branch a commit lands on; empty on a detached head */
  branch: string;
  /** files of this project a commit would take */
  changes: number;
  /** the project's own folder (`~/…`), where a new repository would go */
  folder: string;
}

/** One commit of the project's folder: a stage to jump back to (.design/project-stages.md). */
export interface Stage {
  id: string;
  /** when the commit was made (ISO) */
  at: string;
  message: string;
}

/** A text file a jump back would change: what is on disk now, what the stage holds (null = written or removed). */
export interface StageFile {
  path: string;
  before: string | null;
  after: string | null;
}

export interface StagePlan {
  /** true when this was only asked for the confirm dialog's numbers */
  dry: boolean;
  files: StageFile[];
  /** binary asset changes (pictures, fonts): restored, but Undo does not cover them */
  binary: number;
}

/** The project-level versions a timeline lists, the disk their kept objects use, and the retention rule in force. */
interface VersionList {
  versions: VersionMeta[];
  usage: { bytes: number; objects: number };
  limits: { keep: number; days: number; everyMs: number };
}

export interface VersionDetail {
  version: VersionMeta;
  changes: VersionFileDiff[];
  totals: { changed: number; added: number; removed: number; same: number };
}

interface VersionRestore {
  restored: string;
  /** the state this restore replaced, as a version (null when nothing differed) */
  backup: string | null;
  /** the version this restore created */
  version: string | null;
  files: { path: string; before: string | null; after: string | null }[];
  binary: number;
  same: boolean;
}

export interface BrowseResult {
  /** the folder shown (`~/…` under the home folder) */
  path: string;
  /** the same folder, absolute, to go on from */
  abs: string;
  /** the folder above, null at the root */
  parent: string | null;
  sep: string;
  dirs: { name: string; kind?: ProjectKind }[];
  /** more folders than the list holds */
  more: boolean;
}

export interface FolderGroup {
  id: string;
  path: string;
  members: string[];
}

export interface Reference {
  path: string;
  abs: string;
  state: 'project' | 'group' | 'missing';
  kind?: ProjectKind;
  name?: string;
  members?: { name: string; kind: ProjectKind }[];
}

export interface FolderInfo {
  /** the folder as the server read it, `~/…` under the home folder */
  path: string;
  state: 'project' | 'group' | 'free' | 'busy' | 'file';
  kind?: ProjectKind;
  /** a folder of projects: the ones in it (the first few), and the id it is open under if it is */
  members?: { name: string; kind: ProjectKind }[];
  group?: string;
  /** the name it is already listed under, if any */
  name?: string;
  /** a link to this folder is stale (the folder is gone), so a new project can take its place */
  staleLink?: string;
  /** the folder exists but the server cannot read it right now: it is not free, and its link stays */
  unreadable?: boolean;
  /** the repository a project here commits to, if the folder is in one */
  repo?: string;
}

export interface Health {
  ok: boolean;
  fastEdit: boolean;
  fastModel: string;
  /** image generation is set up (the server's /images route works) */
  imageGen?: boolean;
  claudeCli: boolean;
  projectsDir: string;
  /** the projects folder as a full path (`~/…` under the home folder) */
  projectsPath?: string;
  /** whether the projects folder is inside a git repository */
  projectsInRepo?: boolean;
  /** false when the host keeps every project in its own projects folder (DC_LINKS=0): no opening folders elsewhere */
  links?: boolean;
  version?: string;
  /** the host contract's version (docs/en/embedding.md) */
  protocol?: number;
  basePath?: string;
  /** the server's DC_THEME: a mode name, inline JSON or a parsed .json file */
  theme?: unknown;
  /** the server's DC_LANG: the language when neither the URL nor the person chose */
  lang?: string;
}

/** Where the claude command was found: an explicit setting, the PATH, or a usual install folder (.design/claude-locate.md). */
export type ClaudeFoundSource = 'env' | 'saved' | 'path' | 'common';
/** A `claude` command that answered, or did not; `stale` is a saved setting that stopped answering and was replaced by the fallback. */
export interface ClaudeCommandCheck {
  ok: boolean;
  path: string | null;
  version: string;
  source?: ClaudeFoundSource;
  stale?: string;
}

/** GET /api/ai-config: what is in force and where each value came from (the keys themselves stay on the server). */
export type AiConfig = AiResolved & { claudeCli: boolean; claudeFound: ClaudeCommandCheck; box: { reachable: boolean } };

/** POST /api/ai-config/test-claude: `claude --version`, or one GET to the endpoint (no token, no completion). */
export interface ClaudeEndpointTest {
  ok: boolean;
  ms: number;
  local?: boolean;
  url?: string;
  status?: number;
  error?: 'noCli' | 'badUrl' | 'unreachable' | 'timeout';
}

/** What the dialog saves: a blank field falls back to its default; a key left out is kept as saved. */
export interface AiDraft extends AiSaved {
  /** hand one card's Tingly Box token to another at save: {claude: 'fast'} */
  keyFrom?: KeyFrom;
  /** forget everything saved, keys too */
  reset?: boolean;
}

/** GET /api/projects/:p/image-gen: why Claude Code is, or is not, offered the picture tool here. */
export interface ImageState {
  configured: boolean;
  global: boolean;
  project: boolean;
  on: boolean;
}

export type ServerEvent =
  | { type: 'file'; path: string; content: string; version: string; actor: Actor; by?: string }
  | { type: 'delete'; path: string; actor: Actor }
  | { type: 'journal'; entry: JournalEntry }
  | {
      type: 'delegate';
      id: string;
      state: 'start' | 'progress' | 'done' | 'error' | 'stopped';
      text?: string;
      step?: AgentStep;
      at?: number;
      session?: string;
      continued?: boolean;
      source?: 'editor' | 'cli' | 'mcp';
      /** a message sent into the running turn and what became of it */
      interjection?: { text: string; state: 'queued' | 'sent' | 'read' | 'failed'; at: number };
      /** the partial answer so far while it streams ('' when the block ended) */
      stream?: string;
    }
  | { type: 'assets'; path?: string }
  | { type: 'entries' }
  | { type: 'pointer'; participant: Participant; target: PointerTarget | null };

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error((body as { error?: string }).error ?? res.statusText), { status: res.status, body });
  return body as T;
}

const enc = encodeURIComponent;
const post = (path: string, body: unknown) => call(at(path), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const api = {
  resolve: (p: string) => call(at(`api/resolve/${enc(p)}`)).then((r) => json<{ name: string }>(r)),
  health: () => call(at('api/health')).then((r) => json<Health>(r)),
  aiConfig: () => call(at('api/ai-config')).then((r) => json<AiConfig>(r)),
  saveAiConfig: (d: AiDraft) =>
    call(at('api/ai-config'), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) }).then((r) => json<{ ok: true }>(r)),
  imageState: (p: string) => call(at(`api/projects/${enc(p)}/image-gen`)).then((r) => json<ImageState>(r)),
  setImageState: (p: string, enabled: boolean) =>
    call(at(`api/projects/${enc(p)}/image-gen`), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) }).then((r) => json<ImageState>(r)),
  checkClaudeCommand: (command: string) =>
    call(at('api/ai-config/claude-command'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ command }) }).then((r) => json<ClaudeCommandCheck>(r)),
  testAiConfig: (d: AiDraft) =>
    call(at('api/ai-config/test'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) }).then((r) => json<{ ok: boolean; ms: number; error?: string }>(r)),
  testClaudeEndpoint: (d: AiDraft) =>
    call(at('api/ai-config/test-claude'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) }).then((r) => json<ClaudeEndpointTest>(r)),
  resetClaudeEndpoint: () => call(at('api/ai-config/claude'), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),
  projects: () => call(at('api/projects')).then((r) => json<ProjectCard[]>(r)),
  /** `where` is a folder name in the projects folder, or `{ path }` for a missing or empty folder anywhere; the project's name comes back */
  createProject: (where: string | { path: string }, title: string, kind: ProjectKind = 'design', size?: [number, number], opts: { git?: boolean; look?: string; template?: string } = {}) =>
    call(at('api/projects'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...(typeof where === 'string' ? { name: where } : { path: where.path }), title, kind, ...(size ? { size } : {}), ...(opts.git ? { git: true } : {}), ...(opts.look ? { look: opts.look } : {}), ...(opts.template ? { template: opts.template } : {}) }),
    })
      .then((r) => json<{ ok: true; name?: string; gitError?: string }>(r))
      .then((r) => ({ name: r.name ?? (typeof where === 'string' ? where : ''), gitError: r.gitError })),
  /** what is at a folder anywhere on disk: a project, a free (missing or empty) folder, other files, or a file */
  folder: (path: string) => call(at(`api/folder?path=${enc(path)}`)).then((r) => json<FolderInfo>(r)),
  /** the folders inside a folder; a missing path gives its nearest existing parent, an empty one the home folder */
  browse: (path: string) => call(at(`api/browse?path=${enc(path)}`)).then((r) => json<BrowseResult>(r)),
  /** open a project folder that lives anywhere; the name it is listed under comes back */
  link: (path: string) =>
    call(at('api/links'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) }).then((r) => json<{ name: string }>(r)),
  /** open a folder of projects; they are listed together under the folder's name */
  openFolder: (path: string) =>
    call(at('api/folders'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) }).then((r) => json<FolderGroup>(r)),
  /** the opened folders and the projects each holds now */
  folders: () => call(at('api/folders')).then((r) => json<{ folders: FolderGroup[] }>(r)).then((r) => r.folders),
  /** close an opened folder; its projects and files stay where they are */
  closeFolder: (id: string) => call(at(`api/folders/${enc(id)}`), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),
  /** the projects and folders this project may consult */
  references: (p: string) => call(at(`api/projects/${enc(p)}/references`)).then((r) => json<{ references: Reference[] }>(r)).then((r) => r.references),
  setReferences: (p: string, paths: string[]) =>
    call(at(`api/projects/${enc(p)}/references`), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths }) }).then((r) => json<{ references: Reference[] }>(r)).then((r) => r.references),
  /** take a linked project off the launcher; its folder stays as it is */
  unlink: (p: string) => call(at(`api/links/${enc(p)}`), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),
  /** delete a project: its folder goes to the trash (`id`), from where `restoreTrashed` brings it back */
  trashProject: (p: string) => call(at(`api/projects/${enc(p)}`), { method: 'DELETE' }).then((r) => json<{ id: string }>(r)),
  trash: () => call(at('api/trash')).then((r) => json<TrashedProject[]>(r)),
  restoreTrashed: (id: string) => call(at(`api/trash/${enc(id)}/restore`), { method: 'POST' }).then((r) => json<{ name: string }>(r)),
  /** delete forever; without an id, the whole trash */
  purgeTrashed: (id?: string) => call(at(id ? `api/trash/${enc(id)}` : 'api/trash'), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),
  /** the whole project as one .zip; `full: false` leaves out the change log and the design systems it installed */
  archive: async (p: string, full: boolean): Promise<Blob> => {
    const res = await call(at(`api/projects/${enc(p)}/archive${full ? '' : '?journal=0&systems=0'}`));
    if (!res.ok) await json(res);
    return res.blob();
  },
  /** the project in Claude's own format, as one .zip, and what to know before publishing it */
  claudeDesign: async (p: string): Promise<{ blob: Blob; notes: ClaudeDesignNote[] }> => {
    const res = await call(at(`api/projects/${enc(p)}/claude-design`));
    if (!res.ok) await json(res);
    return { blob: await res.blob(), notes: JSON.parse(decodeURIComponent(res.headers.get('x-dc-notes') ?? '[]')) };
  },
  /** a project from a .zip, a Claude Design package or a Claude Docs .md; the name it was given (and the design systems or notes that came with it) come back */
  importArchive: (file: File) =>
    call(at(`api/archive?file=${enc(file.name)}`), { method: 'POST', headers: { 'content-type': 'application/zip' }, body: file }).then((r) => json<{ name: string; systems: string[]; claudeDesign?: ClaudeDesignKind | 'docs'; notes: ClaudeDesignNote[]; pptx?: { report: string; source: string; diagnostics: PptxDiagnostic[]; slides: PptxReport['slides'] } }>(r)),
  /** rename a project's title and/or file it under a launcher group ('' takes it out of its group) */
  patchProject: (p: string, patch: { title?: string; group?: string }) =>
    call(at(`api/projects/${enc(p)}`), { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }).then((r) => json<{ ok: true }>(r)),
  files: (p: string) => call(at(`api/projects/${enc(p)}/files`)).then((r) => json<{ files: Record<string, FileState> }>(r)),
  /** the earlier versions kept of a doc tab (newest first), and the text of one */
  history: (p: string, path: string) => call(at(`api/projects/${enc(p)}/history?path=${enc(path)}`)).then((r) => json<{ id: string; at: string }[]>(r)),
  keepVersion: (p: string, path: string) => call(at(`api/projects/${enc(p)}/history?path=${enc(path)}`), { method: 'POST' }).then((r) => json<{ ok: true }>(r)),
  historyItem: (p: string, path: string, id: string) => call(at(`api/projects/${enc(p)}/history/item?path=${enc(path)}&id=${enc(id)}`)).then((r) => json<{ content: string }>(r)),
  /** the tabs a delete took out of a doc, for the tabs panel's “Deleted tabs” menu */
  historyDeleted: (p: string) => call(at(`api/projects/${enc(p)}/history/deleted`)).then((r) => json<DeletedTabGroup[]>(r)),
  markTabDeleted: (p: string, path: string, meta: { index: number; tabs: DocTab[] }) =>
    call(at(`api/projects/${enc(p)}/history/deleted?path=${enc(path)}`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(meta),
    }).then((r) => json<{ ok: true }>(r)),
  forgetDeletedTab: (p: string, path: string) => call(at(`api/projects/${enc(p)}/history/deleted?path=${enc(path)}`), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),
  journal: (p: string) => call(at(`api/projects/${enc(p)}/journal`)).then((r) => json<JournalEntry[]>(r)),

  /** project-level versions: the timeline, one version's diff against the project now, a manual version, a restore */
  versions: (p: string) => call(at(`api/projects/${enc(p)}/versions`)).then((r) => json<VersionList>(r)),
  createVersion: (p: string, note?: string) => post(`api/projects/${enc(p)}/versions`, { note }).then((r) => json<{ version: VersionMeta | null }>(r)),
  versionDetail: (p: string, id: string) => call(at(`api/projects/${enc(p)}/versions/${enc(id)}`)).then((r) => json<VersionDetail>(r)),
  restoreVersion: (p: string, id: string) => post(`api/projects/${enc(p)}/versions/${enc(id)}/restore`, {}).then((r) => json<VersionRestore>(r)),

  /** Resolves with the new version, or with `{ conflict }` carrying the file as it is now. */
  async put(
    p: string,
    path: string,
    body: { content: string; baseVersion: string | null; actor: Actor; summary?: string; prompt?: string },
  ): Promise<{ version: string } | { conflict: FileState | null }> {
    const res = await call(at(`api/projects/${enc(p)}/file?path=${enc(path)}`), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 409) return { conflict: ((await res.json()) as { current: FileState | null }).current };
    return json<{ version: string }>(res);
  },

  async remove(p: string, path: string, baseVersion: string): Promise<{ ok: true } | { conflict: FileState | null }> {
    const res = await call(at(`api/projects/${enc(p)}/file?path=${enc(path)}&baseVersion=${enc(baseVersion)}`), { method: 'DELETE' });
    if (res.status === 409) return { conflict: ((await res.json()) as { current: FileState | null }).current };
    return json<{ ok: true }>(res);
  },

  upload: (p: string, file: File, dir?: string) =>
    call(at(`api/projects/${enc(p)}/assets?name=${enc(file.name)}${dir ? `&dir=${enc(dir)}` : ''}`), { method: 'POST', body: file }).then((r) =>
      json<{ path: string; size: number; type: string }>(r),
    ),

  /** keep a file of an imported folder at its own path under uploads/ (uploads/<folder>-<hash>/…) */
  keepUpload: (p: string, path: string, bytes: Uint8Array) =>
    call(at(`api/projects/${enc(p)}/uploads?path=${enc(path)}`), { method: 'PUT', body: bytes as Uint8Array<ArrayBuffer> }).then((r) => json<{ path: string; size: number }>(r)),

  assets: (p: string) => call(at(`api/projects/${enc(p)}/assets`)).then((r) => json<{ path: string; size: number }[]>(r)),

  /** The project folder's files for the files pane: dot files and node_modules are never listed. */
  entries: (p: string) =>
    call(at(`api/projects/${enc(p)}/entries`)).then((r) => json<{ entries: { path: string; size: number; mtime: number }[] }>(r)),

  /** URL of one file of the folder, read-only (the files pane's preview, thumbnails and "open in new window"). */
  entryUrl: (p: string, path: string) => `${SERVER}/api/projects/${enc(p)}/entry?path=${encodeURIComponent(path)}`,

  /** One file of the folder, read-only, as bytes. */
  entryBytes: (p: string, path: string) => call(at(`api/projects/${enc(p)}/entry?path=${enc(path)}`)).then((r) => r.arrayBuffer()),

  removeAsset: (p: string, path: string) =>
    call(at(`api/projects/${enc(p)}/assets?path=${enc(path)}`), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),

  installDs: (p: string, source: DesignSystemChoice) =>
    call(at(`api/projects/${enc(p)}/design-systems`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(typeof source === 'string' ? { from: source } : source),
    }).then((r) => json<{ record: unknown; fonts: string[] }>(r)),

  /** Where each installed design system stands against its source (`.design/design-system-unified.md`). */
  dsCheck: (p: string) =>
    call(at(`api/projects/${enc(p)}/design-systems/check`), { method: 'POST' }).then((r) => json<{ systems: DsUpdate[] }>(r)),

  /** An installed system's current source tokens, for an explicit Sync; nothing is written until the editor does. */
  dsSource: (p: string, namespace: string) =>
    call(at(`api/projects/${enc(p)}/design-systems/source?namespace=${enc(namespace)}`)).then((r) =>
      json<{ tokens: string; version: string; title: string; artifact: string; source: DesignSystemChoice; state: DsUpdate['state'] }>(r),
    ),

  /** The projects whose pages this one can take, each with its pages (.design/cross-kind-embedding.md). */
  linkSources: (p: string) => call(at(`api/projects/${enc(p)}/link-sources`)).then((r) => json<{ sources: LinkSource[] }>(r)),

  /** Put a page of another project in this one, live (an artboard, a frozen dashboard; its picture is drawn after) or as a picture; the caller puts it on the page. */
  linkPage: (p: string, from: string, page: string, mode?: LinkMode) =>
    post(`api/projects/${enc(p)}/link-page`, { from, page, ...(mode ? { mode } : {}) }).then((r) => json<{ record: LinkedPage; size: [number, number] | null; title: string }>(r)),

  /** The picture kept beside a live copy (drawn first when it is not there yet), and its pixel size. */
  linkPoster: (p: string, path: string) => post(`api/projects/${enc(p)}/link-poster`, { path }).then((r) => json<{ poster: string; size: [number, number] | null }>(r)),

  /** Where each linked page stands against its original. */
  linkCheck: (p: string) => post(`api/projects/${enc(p)}/link-check`, {}).then((r) => json<{ links: LinkCheck[] }>(r)),

  /** Copy the original of a linked page again. */
  linkRefresh: (p: string, path: string) => post(`api/projects/${enc(p)}/link-refresh`, { path }).then((r) => json<{ record: LinkedPage; changed: boolean; size: [number, number] | null }>(r)),

  /** Take back the last update (or unlink) of a linked page. */
  linkUndo: (p: string, path: string) => post(`api/projects/${enc(p)}/link-undo`, { path }).then((r) => json<{ record: LinkedPage }>(r)),

  /** Let go of the original: the record goes, the copy stays. */
  linkUnlink: (p: string, path: string) => post(`api/projects/${enc(p)}/link-unlink`, { path }).then((r) => json<{ record: LinkedPage }>(r)),

  /** Convert a PowerPoint into slides for the open deck: a pure conversion (nothing is written);
   * the slides' media rides along as base64 and the editor performs the append transaction. */
  pptxSlides: (p: string, bytes: Uint8Array, name: string) =>
    call(at(`api/projects/${enc(p)}/pptx-slides?name=${enc(name)}`), {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: bytes as Uint8Array<ArrayBuffer>,
    }).then((r) => json<PptxAppendPlan>(r)),

  /** Turn the open deck into a new motion project (the deck is only read); the new name, counts and Markdown report come back. */
  convertMotion: (p: string, name?: string) =>
    post(`api/projects/${enc(p)}/convert-motion`, name ? { name } : {}).then((r) => json<{ name: string; scenes: number; skipped: number; report: string }>(r)),
  /** One page sent to a new project of another kind (slide / scene / artboard). */
  convertPage: (p: string, body: { page: string; to: 'slides' | 'motion' | 'design'; name?: string }) =>
    post(`api/projects/${enc(p)}/convert-page`, body).then((r) => json<{ name: string; kind: 'slides' | 'motion' | 'design'; id: string; title: string; losses: number; report: string }>(r)),
  /** Copy media from another project by path (a pasted page's pictures and fonts); an existing file is kept. */
  copyAssets: (p: string, from: string, paths: string[]) =>
    post(`api/projects/${enc(p)}/copy-assets`, { from, paths }).then((r) => json<{ copied: string[]; missing: string[] }>(r)),

  uninstallDs: (p: string, namespace: string) =>
    call(at(`api/projects/${enc(p)}/design-systems?namespace=${enc(namespace)}`), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),

  /** Where a project's assets are served (for slide frames). */
  /** Can this machine render a motion piece exactly (Chrome or Edge, and ffmpeg)? */
  renderCapabilities: () => call(at('api/render')).then((r) => json<{ chrome: boolean; ffmpeg: boolean }>(r)),
  /** A page as a PDF, printed by the server's Chrome; rejects with status 501 when the machine has none. */
  renderPdf: async (html: string, paper: 'page' | 'a4', signal?: AbortSignal): Promise<Blob> => {
    const res = await call(at('api/pdf'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ html, paper }), signal });
    if (!res.ok) return json<never>(res);
    return res.blob();
  },
  /**
   * Render a motion piece on the server. Progress arrives as lines; resolves to the video's file name
   * (fetch it with `renderedUrl`) and where the time went. Aborting the signal stops the render.
   */
  renderMotion: async (p: string, format: string, opts: { container?: 'mp4' | 'gif'; width?: number; height?: number; fps?: number; quality?: string; from?: number; to?: number; cover?: boolean; coverFirst?: boolean }, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<{ file: string; report: ExportReport }> => {
    const res = await call(at(`api/projects/${enc(p)}/render`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format, ...opts }), signal });
    if (!res.ok || !res.body) return json<never>(res);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (value) buf += value;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const msg = JSON.parse(buf.slice(0, i)) as { progress?: [number, number]; done?: string; report?: ExportReport; error?: string; code?: string };
        buf = buf.slice(i + 1);
        if (msg.progress) onProgress(msg.progress[0], msg.progress[1]);
        else if (msg.done) return { file: msg.done, report: msg.report! };
        else if (msg.code) throw Object.assign(new Error(msg.error ?? ''), { code: msg.code });
      }
      if (done) throw new Error('the render ended without a file');
    }
  },
  /** An export made in the browser tells the server how it went, so the log has both routes. */
  logExport: (p: string, report: ExportReport, why?: string) =>
    void call(at(`api/projects/${enc(p)}/export-report`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report, why }) }).catch(() => {}),
  renderedUrl: (p: string, file: string) => `${SERVER}/api/projects/${enc(p)}/render/${enc(file)}`,
  /** The open page's report for Claude Code (`.runs.json`): a dashboard's, or a deck's self-check. */
  writeRuns: (p: string, report: unknown) => call(at(`api/projects/${enc(p)}/runs`), { method: 'PUT', body: JSON.stringify(report, null, 1) }).then((r) => json<{ ok: true }>(r)),
  /** A picture of one slide as the open deck drew it, kept in `renders/look/` for Claude Code to look at. */
  putSlidePicture: (p: string, id: string, png: Blob) => call(at(`api/projects/${enc(p)}/look/${enc(id)}.png`), { method: 'PUT', body: png }).then((r) => json<{ ok: true; path: string }>(r)),
  rawBase: (p: string) => `${SERVER}/api/projects/${enc(p)}/raw/`,
  /** rawBase for the frames that draw a project's pictures: `rev` changes when an outside edit replaces one, so the frame asks for it again */
  frameBase: (p: string, rev: number) => `${SERVER}/api/projects/${enc(p)}/raw/${rev ? `?v=${rev}` : ''}`,

  fastEdit: (p: string, messages: ModelMessage[], signal: AbortSignal, kind?: string) =>
    call(at(`api/projects/${enc(p)}/fast-edit`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages, kind }),
      signal,
    }),

  delegate: (p: string, body: unknown) =>
    call(at(`api/projects/${enc(p)}/delegate`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<{ id: string }>(r)),

  /** the project's stored conversation record, oldest first (.design/chat-panel.md) */
  transcript: (p: string) => call(at(`api/projects/${enc(p)}/transcript`)).then((r) => json<Turn[]>(r)),

  /** hand the server a finished fast-model turn to keep; best effort */
  keepTurn: (p: string, turn: Turn) =>
    void call(at(`api/projects/${enc(p)}/transcript`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(turn) }).catch(() => {}),

  conversation: (p: string) => call(at(`api/projects/${enc(p)}/conversation`)).then((r) => json<Conversation | null>(r)),

  stopDelegate: (p: string, id: string) => call(at(`api/projects/${enc(p)}/delegate/${enc(id)}`), { method: 'DELETE' }).then((r) => json<{ ok: boolean }>(r)),

  /** a message sent into a running turn: 'sent' into the process, or 'queued' for the next turn */
  delegateMessage: (p: string, id: string, text: string) =>
    call(at(`api/projects/${enc(p)}/delegate/${enc(id)}/message`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    }).then((r) => json<{ ok: true; state: 'sent' | 'queued' }>(r)),

  /** `init`: the project is in no repository, and the person agreed to give it one of its own */
  commit: (p: string, message: string, init = false) =>
    call(at(`api/projects/${enc(p)}/commit`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message, init }),
    }).then((r) => r.json() as Promise<{ ok: boolean; output: string }>),
  /** where a commit of this project would land */
  git: (p: string) => call(at(`api/projects/${enc(p)}/git`)).then((r) => json<GitState>(r)),

  /** the project's commits, newest first; empty when there is no repository (or no commit) yet */
  stages: (p: string) => call(at(`api/projects/${enc(p)}/git/stages`)).then((r) => json<{ repo: boolean; stages: Stage[] }>(r)),
  /** jump back: `dry` only reports the files the jump would change */
  restoreStage: (p: string, stage: string, dry = false) =>
    call(at(`api/projects/${enc(p)}/git/restore`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ stage, dry }),
    }).then((r) => json<StagePlan>(r)),

  events(p: string, on: (e: ServerEvent) => void, onStatus: (s: 'open' | 'closed') => void): () => void {
    const es = new EventSource(at(`api/projects/${enc(p)}/events`));
    es.onopen = () => onStatus('open');
    es.onerror = () => onStatus('closed');
    es.onmessage = (m) => {
      try {
        on(JSON.parse(m.data));
      } catch {
        // ignore
      }
    };
    return () => es.close();
  },
};
