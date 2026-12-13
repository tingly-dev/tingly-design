import {
  parseCanvas,
  CANVAS_FILE,
  type Actor,
  type CanvasJson,
  type JournalEntry,
  DECK_FILE,
  deckOrder,
  parseDeck,
  type DeckJson,
  type ProjectKind,
} from '@dc/core';
import { type FileState, type Health } from '../api';

/**
 * Editor state. Each file has the last version the server confirmed and a
 * queue of pending edits. What the canvas shows is the newest pending
 * result (optimistic), so edits appear instantly; the queue then saves them
 * one by one against the server's version. On a 409 the edit is replayed on
 * the newer file — which is why every edit is kept as a function of the
 * source, not as a finished string.
 */
export interface Pending {
  id: number;
  basis: string;
  optimistic: string;
  apply: (src: string) => string | Promise<string>;
  actor: Actor;
  summary: string;
  prompt?: string;
}

export interface FileEntry {
  server: FileState | null;
  pending: Pending[];
}

interface UndoItem {
  file: string;
  before: string;
  after: string;
  /** a change spanning files (a PPTX appended to this deck): its undo removes exactly these slides */
  batch?: { ids: string[]; sources: Record<string, string> };
  /** items of one group are undone and redone together */
  group?: number;
}

export interface ProjectState {
  project: string | null;
  /** design canvas or slide deck, from the project's files */
  kind: ProjectKind | null;
  health: Health | null;
  connected: boolean;
  loaded: boolean;
  files: Record<string, FileEntry>;
  drafts: Record<string, string>;
  /** a preview window's changes: shown and undone like any edit, never saved (see preview.ts) */
  previewEdits: Record<string, string>;
  journal: JournalEntry[];
  undo: UndoItem[];
  redo: UndoItem[];
}

export function projectInitial(): ProjectState {
  return {
    project: null,
    kind: null,
    health: null,
    connected: false,
    loaded: false,
    files: {},
    drafts: {},
    previewEdits: {},
    journal: [],
    undo: [],
    redo: [],
  };
}

export function display(s: ProjectState, file: string): string | undefined {
  const d = s.drafts[file];
  if (d !== undefined) return d;
  // a preview's change is the work on screen, though the file on disk never heard of it
  const p = s.previewEdits[file];
  if (p !== undefined) return p;
  const e = s.files[file];
  if (!e) return undefined;
  return e.pending.length ? e.pending[e.pending.length - 1].optimistic : e.server?.content;
}

let canvasCache: { text: string | undefined; canvas: CanvasJson } = { text: undefined, canvas: parseCanvas(undefined) };
export function canvasOf(s: ProjectState): CanvasJson {
  const text = display(s, CANVAS_FILE);
  if (text !== canvasCache.text) canvasCache = { text, canvas: parseCanvas(text) };
  return canvasCache.canvas;
}

let deckCache: { text: string | undefined; deck: DeckJson } = { text: undefined, deck: parseDeck(undefined) };
export function deckOf(s: ProjectState): DeckJson {
  const text = display(s, DECK_FILE);
  if (text !== deckCache.text) deckCache = { text, deck: parseDeck(text) };
  return deckCache.deck;
}

let idsCache: { deck: DeckJson | null; keys: string; ids: string[] } = { deck: null, keys: '', ids: [] };
/** Slide ids in deck order (files `order` leaves out come last), stable between renders. */
export function slideIds(s: ProjectState): string[] {
  const deck = deckOf(s);
  const keys = Object.keys(s.files).filter((f) => f.startsWith('slides/') && (s.files[f].server || s.files[f].pending.length)).join('|');
  if (idsCache.deck !== deck || idsCache.keys !== keys) idsCache = { deck, keys, ids: deckOrder(deck, keys ? keys.split('|') : []) };
  return idsCache.ids;
}
