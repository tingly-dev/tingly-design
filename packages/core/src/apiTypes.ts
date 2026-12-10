import type { AgentStep } from './activity';
import type { Actor, JournalEntry } from './canvas';
import type { ProjectKind } from './kinds';
import type { Participant, PointerTarget } from './pointer';
import type { Verification } from './runs';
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
  /** the folder, `~/…` under the home folder */
  path: string;
  abs: string;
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
    }
  /** images or fonts were added or removed (binary files carry no content in events) */
  | { type: 'assets'; path?: string }
  /** a file the editor does not track changed (a tool's data beside the project's own files): the files pane re-lists */
  | { type: 'entries' }
  /** a participant says where it is working (`POST …/pointer`), or that it stopped (`target` null) */
  | { type: 'pointer'; participant: Participant; target: PointerTarget | null };
