import type { AgentStep } from './activity';
import type { AgentDecision, AgentRequest } from './agentDecode';
import type { AiResolved, AiSaved, KeyFrom } from './aiConfig';
import type { Actor, JournalEntry } from './canvas';
import type { ClaudeFoundSource } from './claudeLocate';
import type { DocTab } from './docs';
import type { ProjectKind } from './kinds';
import type { Participant, PointerMode, PointerTarget, ReadWhat } from './pointer';
import type { PptxDiagnostic, PptxReport } from './pptx';
import type { Verification } from './runs';
import type { Params } from './sql';
import type { VersionFileDiff, VersionMeta } from './versions';

/**
 * Wire types shared by the server and the editor: what the HTTP JSON routes answer with, and what the
 * project event stream carries. They live here so the two sides cannot drift apart; the implementations
 * stay where they belong (the server answers them, the editor consumes them).
 */

/** One project file as the server keeps it: its text and the version a write must name to overwrite it. */
export interface FileState {
  content: string;
  version: string;
}

/** A folder holding projects side by side, opened as a group (`.design/folder-groups.md`). */
export interface FolderGroup {
  id: string;
  /** the folder, `~/…` under the home folder */
  path: string;
  /** the names of the projects in it now */
  members: string[];
}

/** Another project, or an opened folder of projects, that one project may consult (`.design/folder-groups.md`). */
export interface Reference {
  /**
   * what the request names it by and the dialog shows: the folder, `~/…` under the home folder (Node), or the
   * project's name on a backend that keeps its folder to itself (Go)
   */
  path: string;
  /** the absolute folder; only a backend that shows its folders sends it */
  abs?: string;
  /** a project, a folder of projects, or a folder that is gone */
  state: 'project' | 'group' | 'missing';
  kind?: ProjectKind;
  /** the name a project is listed under, if it is */
  name?: string;
  /** the projects in a folder of projects, by folder name and kind */
  members?: { name: string; kind: ProjectKind }[];
}

/** One version of the project and what restoring it over the project as it is now would change. */
export interface VersionDetail {
  version: VersionMeta;
  changes: VersionFileDiff[];
  totals: { changed: number; added: number; removed: number; same: number };
}

/** How the Claude Code card's "Test" answered, without ever carrying the token. */
export interface ClaudeEndpointTest {
  ok: boolean;
  ms: number;
  /** the local sign-in was tested (the command answers), so there is no URL */
  local?: boolean;
  /** the address that was tried (never the token) */
  url?: string;
  /** what it answered, when it answered */
  status?: number;
  error?: 'noCli' | 'badUrl' | 'unreachable' | 'timeout';
}

/** What the project's event stream carries (`GET /api/projects/:p/events`). */
export type ServerEvent =
  /** `by`: the editor window that saved it (its `x-dc-client`), so the others can show where it worked */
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
      /** a message the person sent into the running turn, and what became of it (`.design/chat-interject.md`) */
      interjection?: { text: string; state: 'queued' | 'sent' | 'read' | 'failed'; at: number };
      /** the answer being written now (partial stream-json output), full text so far; '' when the block ended */
      stream?: string;
      /** a tool call that failed, with the one-line reason the agent saw (a permission denial, a missing Chrome) */
      toolError?: { tool: string; message: string };
      /** at the end of a run: whether it checked what it drew, and what that found */
      verification?: Verification;
      /** the agent waits for the person: may it run a tool it was not given (.design/agent-host-integration.md) */
      request?: AgentRequest;
      /** what was answered */
      decision?: AgentDecision & { id: string };
    }
  /** images or fonts were added or removed (binary files carry no content in events) */
  | { type: 'assets'; path?: string }
  /** a file the editor does not track changed (a tool's data beside the project's own files): the files pane re-lists */
  | { type: 'entries' }
  /** a participant says where it is working (`POST …/pointer`), or that it stopped (`target` null); `mode` 'read' = it is looking, not changing (default 'write'); a read with `file: ''` looks at the project as a whole */
  | { type: 'pointer'; participant: Participant; target: PointerTarget | null; mode?: PointerMode; what?: ReadWhat };

// ---------------------------------------------------------------- editor-side wire types
//
// The routes below used to be declared inside `apps/editor/src/api.ts`; they move here so the server and
// the editor share one description of what each route answers (`.design/suite-architecture.md` §2.4).

/** Optional HTTP operations, independent of iframe messaging. Reading files is required. */
export interface BackendCapabilities {
  projects?: boolean;
  createProject?: boolean;
  duplicateProject?: boolean;
  renameProject?: boolean;
  trashProject?: boolean;
  trash?: boolean;
  restoreTrashed?: boolean;
  entries?: boolean;
  assetList?: boolean;
  upload?: boolean;
  keepUpload?: boolean;
  /** DELETE /uploads: an unsent attachment upload can be taken back */
  discardUpload?: boolean;
  journal?: boolean;
  write?: boolean;
  assets?: boolean;
  events?: boolean;
  agent?: boolean;
  /** with `agent`, `PUT P/references` saves the other work a run may read (.design/folder-groups.md) */
  references?: boolean;
  /** `P/agent/brief`: the brief a built-in run would get, for a host's own agent (.design/agent-host-integration.md) */
  agentBrief?: boolean;
  /** `P/agent/lease`: a host's agent holds the project while it works */
  agentLease?: boolean;
  git?: boolean;
  archive?: boolean;
  archiveFull?: boolean;
  importArchive?: boolean;
  /** the import route also takes a Claude Design package (a server that reads only project ZIPs leaves it out) */
  importClaudeDesign?: boolean;
  export?: boolean;
  history?: boolean;
  /** a dashboard's live queries (`POST P/query`) through the server's connectors */
  query?: boolean;
  /** design systems installed into a canvas, deck or doc: install, remove, check and read a source (`P/design-systems`) */
  designSystems?: boolean;
  /** with `createProject`, a new project may start from a starter template (`template` in the create request) */
  templates?: boolean;
  /** a motion piece's sound: `P/assets?dir=audio` keeps a file in `audio/` (up to 50 MB) and `/raw/audio/…` serves it (`.design/motion-audio.md`) */
  audio?: boolean;
  /** a deck converts into a new motion project (`P/convert-motion`) */
  convertMotion?: boolean;
  /** a motion piece's effects catalog: `P/effects` lists the project's and the person's own, `P/effects/save` and `P/effects/use` copy between them (`.design/motion-effects-catalog.md`); Node only for now */
  motionEffects?: boolean;
  /** the project as a Claude Design package (`P/claude-design`), apart from render `export` jobs */
  claudeDesign?: boolean;
  /** pages of other projects linked in (`P/link-sources`, `P/link-page`, `P/link-check`, `P/link-refresh`, `P/link-poster`, `P/link-undo`, `P/link-unlink`); a Go backend has it with a host page renderer */
  linkedPages?: boolean;
  /** an adopted work's `content.json` (copy and values by key, `.design/content-i18n.md` §13) is a project file it reads and writes */
  content?: boolean;
}

/** Legacy servers advertise nothing. Once present, the object is an explicit allowlist. */
export function backendSupports(capabilities: BackendCapabilities | undefined, key: keyof BackendCapabilities, legacyDuplicate?: boolean): boolean {
  // New operations must not inherit the legacy blanket grant.
  if (key === 'duplicateProject') return capabilities === undefined
    ? legacyDuplicate === true
    : capabilities?.duplicateProject === true && capabilities.write === true;
  if (key === 'importArchive' && capabilities !== undefined) return capabilities?.importArchive === true && capabilities.write === true;
  // Before journal had its own flag, history included it. An explicit false still wins.
  if (key === 'journal' && capabilities?.journal === undefined && capabilities?.history === true) return true;
  return capabilities === undefined || capabilities?.[key] === true;
}

/** What the editor learns about the server and its capabilities on load (`GET /api/health`). */
export interface Health {
  /** Legacy opt-in only when backendCapabilities is absent. */
  duplicateProject?: boolean;
  backendCapabilities?: BackendCapabilities;
  ok: boolean;
  /** image generation is set up (the server's /images route works) */
  imageGen?: boolean;
  /** features in trial the server has switched on (`.design/music-score.md` §12); absent = none */
  experimental?: { score?: boolean };
  claudeCli: boolean;
  projectsDir: string;
  /** the projects folder as a full path (`~/…` under the home folder) */
  projectsPath?: string;
  /**
   * No longer sent: every project keeps a repository of its own (.design/project-git.md), so where the
   * projects folder sits says nothing about a new project. Kept for older servers' answers.
   */
  projectsInRepo?: boolean;
  /** false when the host keeps every project in its own projects folder (`server.links: false`) */
  links?: boolean;
  version?: string;
  /** the host contract's version (docs/en/embedding.md) */
  protocol?: number;
  basePath?: string;
  /** the config's `editor.theme`: a mode name, inline JSON or a parsed .json file */
  theme?: unknown;
  /** the config's `editor.lang`: the language when neither the URL nor the person chose */
  lang?: string;
}

/** A `claude` command that answered, or did not; `stale` is a saved setting that stopped answering. */
export interface ClaudeCommandCheck {
  ok: boolean;
  path: string | null;
  version: string;
  source?: ClaudeFoundSource;
  stale?: string;
}

/** `GET /api/ai-config`: what is in force and where each value came from (keys stay on the server). */
export type AiConfig = AiResolved & { claudeCli: boolean; claudeFound: ClaudeCommandCheck; box: { reachable: boolean } };

/** What the AI settings dialog saves: a blank field falls back to its default; a key left out is kept. */
export interface AiDraft extends AiSaved {
  /** hand one card's Tingly Box token to another at save: {claude: 'image'} */
  keyFrom?: KeyFrom;
  /** forget everything saved, keys too */
  reset?: boolean;
}

/** `GET /api/projects/:p/image-gen`: why Claude Code is, or is not, offered the picture tool here. */
export interface ImageState {
  configured: boolean;
  global: boolean;
  project: boolean;
  on: boolean;
}

/** One dashboard dataset call (`POST /api/projects/:p/query`): the connector to ask, and the filters in force. */
export interface DashQueryRequest {
  connector: string;
  tool: string;
  args: Record<string, unknown>;
  params?: Params;
}

/** What that call answers: the connector's answer, or why it could not give one (`failed` / `refused` / `absent`). */
export type DashQueryResult =
  | { ok: true; answer: unknown; ms: number }
  | { ok: false; state: string; message: string; ms?: number };

/** `GET /api/projects/:p/git`: where a commit of this project would land. */
export interface GitState {
  /** the project's own repository, its folder (`~/…`), or null when it has none yet (.design/project-git.md) */
  repo: string | null;
  /** a repository around the folder (`~/…`) that a commit leaves alone, or null; older servers leave it out */
  outer?: string | null;
  /** the branch a commit lands on; empty on a detached head */
  branch: string;
  /** files of this project a commit would take */
  changes: number;
  /** the project's own folder (`~/…`), where a new repository would go */
  folder: string;
}

/** One commit of the project's folder: a stage to jump back to (`.design/project-stages.md`). */
export interface Stage {
  id: string;
  /** when the commit was made (ISO) */
  at: string;
  message: string;
}

/** A text file a jump back would change: what is on disk now, what the stage holds (null = written/removed). */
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

/** The project-level versions a timeline lists, the disk their kept objects use, and the retention rule. */
export interface VersionList {
  versions: VersionMeta[];
  usage: { bytes: number; objects: number };
  limits: { keep: number; days: number; everyMs: number };
}

export interface VersionRestore {
  restored: string;
  /** the state this restore replaced, as a version (null when nothing differed) */
  backup: string | null;
  /** the version this restore created */
  version: string | null;
  files: { path: string; before: string | null; after: string | null }[];
  binary: number;
  same: boolean;
}

/** The folders inside a folder, for the launcher's folder picker. */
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

/** What is at a folder anywhere on disk, before the launcher opens or creates there. */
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

/** A PPTX converted for the open deck: the slides as sources, their media, the page shape and diagnostics. */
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

