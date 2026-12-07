import { create } from 'zustand';
import { initialChatOpen, initialPane, type PaneId } from '../panes';
import { turnOfDelegate, turnOfFast } from '../turnsCore';
import { readRemarks, reviewInitial, type ReviewState } from './review';
import { agentInitial, agentReset, delegateEventPatch, endTurnPatch, type AgentState, type DelegateState, type FastState } from './agent';
import { openProjectIn, type ProjectCtx } from './project';
import { assetsInitial, bumpAssetRev, type AssetsCtx, type AssetsState } from './assets';
import { handleEvent, type EventCtx } from './events';
import { selectionInitial, watchSelection, type SelectionCtx, type SelectionState, type MoveDrag } from './selection';
import { dismissFollowUpIn, forgetChangeIn, openPaneIn, recordChangeIn, setBarCollapsedIn, toggleChatIn, togglePaneIn, undoDelegateIn, watchFast, watchPanes, type RequestCtx } from './request';
import { uiInitial, type UiState } from './ui';
import { slidesInitial, type SlidesState } from '../components/slides/state';
import { motionInitial, type MotionState } from '../components/motion/state';
import {
  parseCanvas,
  parseDc,
  type DcDoc,
  CANVAS_FILE,
  type Actor,
  type Turn,
  type CanvasJson,
  type JournalEntry,
  DECK_FILE,
  deckOrder,
  parseDeck,
  stringifyDeck,
  type DeckJson,
  type ProjectKind,
  type ConfigChange,
} from '@dc/core';
import { type FileState, type Health, type ServerEvent } from '../api';
import { clearPointers, pointChange, showPointer } from '../pointers';
import { emitAssetsChanged, emitDataChanged } from '../fileEvents';
import { parsed } from '../parseDoc';
import { headlessRun } from '../headlessSink';
import { deleteFile, edit, editParsed } from '../editEngine';

export { deleteBoard, deleteFile, dropGroup, edit, editCanvas, editElement, editParsed, enqueueResult, inertDocument, isLastGroup, isSaving, newUndoGroup, redo, retypeText, undo } from '../editEngine';
export { sameSel, selKey } from './selection';
export type { MoveDrag, Sel, Selection, Tool } from './selection';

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

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
  /** one thing the toast offers to do, such as undoing what it reports */
  action?: { label: string; run: () => void };
}


export interface State extends AgentState, ReviewState, UiState, SlidesState, MotionState, AssetsState, SelectionState {
  project: string | null;
  /** design canvas or slide deck, from the project's files */
  kind: ProjectKind | null;
  health: Health | null;
  connected: boolean;
  loaded: boolean;
  files: Record<string, FileEntry>;
  drafts: Record<string, string>;
  journal: JournalEntry[];
  /** the side pane open in the right column (inspector, data sources, code, comments), or none; see panes.ts */
  pane: PaneId | null;
  /** the conversation column on the left, open beside the kind's own list and the right pane */
  chatOpen: boolean;
  panelTab: 'props' | 'code' | 'tweaks' | 'theme';
  /** rendered instances per tid, per artboard (for "Repeating group · N items") */
  counts: Record<string, Record<number, number>>;
  /** layer-tree hover, mirrored as an outline inside the artboard */
  layerHover: { file: string; tid: number } | null;
  /** current page id ('' = the first page) */
  page: string;
  /** an artboard opened full window */
  focused: string | null;
  /** a note being retyped on the canvas */
  editingNote: string | null;
  /** an image item whose framing is being cropped on the canvas (the frame is the crop window) */
  cropping: string | null;
  menu: { x: number; y: number } | null;
  /** an element dragged out of its artboard, drawn and landed by the canvas (`.design/element-move.md`) */
  moveDrag: MoveDrag | null;
  /** the "Move to artboard…" list, at a screen point */
  moveMenu: { x: number; y: number } | null;
  /** the form for what the selected element holds (a picture's source, a link's address, a card's parts), opened by a double-click or Enter; see expand.ts */
  expand: { file: string; tid: number; x: number; y: number; near?: string } | null;
  view: { x: number; y: number; zoom: number };
  viewport: { w: number; h: number };
  runtimeErrors: Record<string, string | null>;
  /** jQuery typed by hand in the Code tab (also filled from the run feed) */
  jqDraft: string;
  toasts: Toast[];
  undo: UndoItem[];
  redo: UndoItem[];
}

export const useStore = create<State>(() => ({
  project: null,
  kind: null,
  health: null,
  connected: false,
  loaded: false,
  files: {},
  drafts: {},
  journal: [],
  pane: null,
  chatOpen: false,
  panelTab: 'props',
  counts: {},
  layerHover: null,
  page: '',
  focused: null,
  editingNote: null,
  cropping: null,
  menu: null,
  moveDrag: null,
  moveMenu: null,
  expand: null,
  view: { x: 80, y: 120, zoom: 0.5 },
  viewport: { w: 1000, h: 700 },
  runtimeErrors: {},
  jqDraft: '',
  ...agentInitial(),
  ...reviewInitial(),
  ...uiInitial(),
  ...slidesInitial(),
  ...motionInitial(),
  ...assetsInitial(),
  ...selectionInitial(),
  toasts: [],
  undo: [],
  redo: [],
}));

const get = useStore.getState;
const set = useStore.setState;

// ----------------------------------------------------------------- reading

export function display(s: State, file: string): string | undefined {
  const d = s.drafts[file];
  if (d !== undefined) return d;
  const e = s.files[file];
  if (!e) return undefined;
  return e.pending.length ? e.pending[e.pending.length - 1].optimistic : e.server?.content;
}

let canvasCache: { text: string | undefined; canvas: CanvasJson } = { text: undefined, canvas: parseCanvas(undefined) };
export function canvasOf(s: State): CanvasJson {
  const text = display(s, CANVAS_FILE);
  if (text !== canvasCache.text) canvasCache = { text, canvas: parseCanvas(text) };
  return canvasCache.canvas;
}

/** Parsed artboard source, cached by content (selectors run on every pan and zoom). */
export { parsed };

let deckCache: { text: string | undefined; deck: DeckJson } = { text: undefined, deck: parseDeck(undefined) };
export function deckOf(s: State): DeckJson {
  const text = display(s, DECK_FILE);
  if (text !== deckCache.text) deckCache = { text, deck: parseDeck(text) };
  return deckCache.deck;
}

export function useDeck(): DeckJson {
  return useStore((s) => deckOf(s));
}

let idsCache: { deck: DeckJson | null; keys: string; ids: string[] } = { deck: null, keys: '', ids: [] };
/** Slide ids in deck order (files `order` leaves out come last), stable between renders. */
export function slideIds(s: State): string[] {
  const deck = deckOf(s);
  const keys = Object.keys(s.files).filter((f) => f.startsWith('slides/') && (s.files[f].server || s.files[f].pending.length)).join('|');
  if (idsCache.deck !== deck || idsCache.keys !== keys) idsCache = { deck, keys, ids: deckOrder(deck, keys ? keys.split('|') : []) };
  return idsCache.ids;
}

export function useSlideIds(): string[] {
  return useStore((s) => slideIds(s));
}

export function editDeck(mutate: (d: DeckJson) => void, summary: string, undoable = true, batch?: { ids: string[]; sources: Record<string, string> }, group?: number): boolean {
  return edit(
    DECK_FILE,
    (src) => {
      const d = structuredClone(parseDeck(src));
      mutate(d);
      return stringifyDeck(d);
    },
    { actor: 'human', summary, undoable, batch, ...(group !== undefined ? { group } : {}) },
  );
}

export function useCanvas(): CanvasJson {
  return useStore((s) => canvasOf(s));
}

// ----------------------------------------------------------------- toasts

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action']): void {
  // an export run from the command line reports its errors there, and nothing else needs showing
  if (headlessRun(text, kind)) return;
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts, { id, text, kind, action }].slice(-4) }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 7000 : action ? 6000 : Math.max(3500, text.length * 60));
}

// ----------------------------------------------------------------- loading

const projectCtx: ProjectCtx = {
  get: () => get(),
  set: (patch) => set(patch as Partial<State>),
  update: (fn) => set((s) => fn(s) as Partial<State>),
  toast: (text) => toast(text),
  slideIds: (s) => slideIds(s as State),
  deckOf: (s) => deckOf(s as State),
  onEvent: (e) => onEvent(e),
  agentReset: () => agentReset(),
  remarks: (name) => readRemarks(name),
  clearPointers: () => clearPointers(),
  initialPane: (kind) => initialPane(kind),
  initialChatOpen: (kind, pane) => initialChatOpen(kind, pane as PaneId | null),
};

export const openProject = (name: string): Promise<void> => openProjectIn(name, projectCtx);

const assetsCtx: AssetsCtx = {
  bump: () => set((s) => ({ assetRev: s.assetRev + 1 })),
};

const eventCtx: EventCtx = {
  get: () => get(),
  set: (patch) => set(patch as Partial<State>),
  update: (fn) => set((s) => fn(s) as Partial<State>),
  toast: (text, kind) => toast(text, kind),
  delegatePatch: (s, e, now) => delegateEventPatch(s as unknown as AgentState, e, now),
  endTurn: (d) => endTurn(turnOfDelegate(d as unknown as DelegateState)),
  setFastDone: (ok) => setFastDone(ok),
  creditedRun: (list) => creditedRun(list as DelegateState[]),
  pointChange: (who, file, before, after) => pointChange(who, file, before, after),
  showPointer: (participant, target) => showPointer(participant, target),
  emitAssetsChanged: () => emitAssetsChanged(),
  emitDataChanged: (path) => emitDataChanged(path),
  bumpAssetRev: () => bumpAssetRev(assetsCtx),
};

function onEvent(e: ServerEvent): void {
  handleEvent(e, eventCtx);
}

/** A setting changed by hand: Claude Code hears of it with the next request, and the bar offers a follow-up when the change is worth one. */
export function recordChange(change: ConfigChange, offer = true): void {
  recordChangeIn(change, offer, requestCtx);
}

/** A change that no longer holds (a design system taken out again): neither the offer nor the report of it stays. */
export function forgetChange(scope: string): void {
  forgetChangeIn(scope, requestCtx);
}

export function dismissFollowUp(): void {
  dismissFollowUpIn(requestCtx);
}

export function setBarCollapsed(on: boolean): void {
  setBarCollapsedIn(on, requestCtx);
}

const endTurn = (turn: Turn): void => set((s) => endTurnPatch(s, turn));

const requestCtx: RequestCtx = {
  get: () => get(),
  set: (patch) => set(patch as Partial<State>),
  update: (fn) => set((s) => fn(s) as Partial<State>),
  subscribe: (fn) => useStore.subscribe((s, prev) => fn(s, prev)),
  fastTurn: (fast) => turnOfFast(fast as unknown as FastState),
  endTurn: (turn) => endTurn(turn),
  deleteFile: (file) => deleteFile(file),
  edit: (file, apply, opts) => {
    edit(file, apply, opts as Parameters<typeof edit>[2]);
  },
};

// a fast-model request is one store value; when it ends it becomes a turn, kept here and by the server
watchFast(requestCtx);

function setFastDone(ok: boolean): void {
  set((s) => ({ fast: { ...s.fast, status: ok ? 'done' : 'error', endedAt: Date.now() } }));
}

/** The run a Claude write belongs to: the newest one running, or one that ended a moment ago (its last writes arrive late). */
function creditedRun(list: DelegateState[]): number {
  for (let i = list.length - 1; i >= 0; i--) {
    const d = list[i];
    if (d.state === 'start' || d.state === 'progress' || (d.endedAt && Date.now() - d.endedAt < 2000)) return i;
  }
  return -1;
}

/** Put back every file a Claude Code run changed, as it was before the run; files it created are removed. */
export function undoDelegate(id: string): void {
  undoDelegateIn(id, requestCtx);
}

// remember which pane is open, per kind and browser; the conversation is one setting for every kind
watchPanes(requestCtx);

/** Open or close the conversation column on the left; a window too narrow to hold it stays closed. */
export function toggleChat(): void {
  toggleChatIn(requestCtx);
}

/** Show a pane (a request, a link from a file chip or a comment): never closes it. */
export function openPane(id: PaneId): void {
  openPaneIn(id, requestCtx);
}

/** Open a pane, or close it when it is the one open. */
export function togglePane(id: PaneId): void {
  togglePaneIn(id, requestCtx);
}

const selectionCtx: SelectionCtx = {
  get: () => get(),
  set: (patch) => set(patch),
  subscribe: (fn) => useStore.subscribe((s, prev) => fn(s, prev)),
};

watchSelection(selectionCtx);
