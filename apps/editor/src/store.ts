import { create } from 'zustand';
import { chatFits, initialChatOpen, initialPane, KIND_PANE_IDS, rememberChat, rememberPane, type PaneId } from './panes';
import { turnOfDelegate, turnOfFast } from './turns';
import { readRemarks, reviewInitial, type ReviewState } from './store/review';
import { agentInitial, agentReset, delegateEventPatch, endTurnPatch, type AgentState, type DelegateState } from './store/agent';
import {
  rebaseSwap,
  parseCanvas,
  parseDc,
  type DcDoc,
  CANVAS_FILE,
  type Actor,
  type Turn,
  type CanvasJson,
  type JournalEntry,
  type Mode,
  type Inspect,
  DECK_FILE,
  deckOrder,
  parseDeck,
  projectKind,
  stringifyDeck,
  type DeckJson,
  type ProjectKind,
  isDataPath,
  followUpFor,
  changeScope,
  isStream,
  mergeChange,
  type ConfigChange,
  participantOf,
} from '@dc/core';
import { api, CLIENT_ID, type FileState, type Health, type ServerEvent } from './api';
import { clearPointers, pointChange, showPointer } from './pointers';
import { t } from './i18n';
import { headlessRun } from './headless';
import { readPref, writePref } from './local';
import { deleteFile, edit, editParsed } from './editEngine';

export { deleteBoard, deleteFile, dropGroup, edit, editCanvas, editElement, editParsed, enqueueResult, inertDocument, isLastGroup, isSaving, newUndoGroup, redo, retypeText, undo } from './editEngine';

/**
 * Editor state. Each file has the last version the server confirmed and a
 * queue of pending edits. What the canvas shows is the newest pending
 * result (optimistic), so edits appear instantly; the queue then saves them
 * one by one against the server's version. On a 409 the edit is replayed on
 * the newer file — which is why every edit is kept as a function of the
 * source, not as a finished string.
 */

/** One thing a person can select: an element, an artboard/slide, or a canvas note. */
export type Sel = { kind: 'el'; file: string; tid: number } | { kind: 'board'; file: string } | { kind: 'note'; id: string };

/**
 * The selection is the whole set (`selected`), and `selection` is its primary
 * member: the one the layer tree scrolls to and the one that carries the strong
 * handles. Most commands still read `selection`; a single selection is a set of
 * one, so a piece of code that sets `selection` and nothing else collapses the
 * set to that one (see the subscription below).
 */
export type Selection = Sel | null;

/** Two selections address the same thing. */
export function sameSel(a: Sel | null | undefined, b: Sel | null | undefined): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'el' && b.kind === 'el') return a.file === b.file && a.tid === b.tid;
  if (a.kind === 'board' && b.kind === 'board') return a.file === b.file;
  if (a.kind === 'note' && b.kind === 'note') return a.id === b.id;
  return false;
}

/** The key a selection is addressed by in the layer tree (`file#tid`, `file`, `note:id`). */
export function selKey(s: Sel): string {
  return s.kind === 'el' ? `${s.file}#${s.tid}` : s.kind === 'board' ? s.file : `note:${s.id}`;
}

/**
 * An element being dragged out of its artboard (`.design/element-move.md`): the editor draws a shadow
 * at `place` (page px), highlights `target`, and lands the element there on release.
 */
export interface MoveDrag {
  from: string;
  tid: number;
  /** the element's own box in artboard px */
  rect: { x: number; y: number; w: number; h: number };
  /** the CSS width the element keeps */
  width: number;
  /** pointer in page px */
  at: { x: number; y: number };
  /** where inside the element the pointer grabbed it, so that point stays under the pointer */
  grab: { x: number; y: number };
  /** where the element started, for the Shift axis constraint */
  origin: { x: number; y: number };
  /** the element's top-left in page px after the axis constraint */
  place: { x: number; y: number };
  target: string | null;
  /** the artboard under the pointer is locked: it shows, but the element cannot land there */
  targetLocked: boolean;
  alt: boolean;
  shift: boolean;
}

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

export type Tool = 'select' | 'hand' | 'text' | 'frame' | 'note' | 'draw' | 'rect' | 'oval' | 'line' | 'arrow' | 'scale';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
  /** one thing the toast offers to do, such as undoing what it reports */
  action?: { label: string; run: () => void };
}

/** Presenting a deck: which slide, how far its builds have played, how many steps it has. */
export interface Present {
  index: number;
  step: number;
  total: number;
  /** the slide being left, while a transition plays */
  leaving: { index: number; dir: 1 | -1 } | null;
  notes: boolean;
  /** slide indexes a prototype link jumped from, so Backspace can return to them */
  history: number[];
  /** the screen is black while the speaker talks over it (B) */
  blank: boolean;
  /** the key-help overlay (?) */
  help: boolean;
  /** digits typed so far for "go to slide", shown while they are entered */
  typed: string;
  /**
   * a second window is the presenter console (notes, next slide, timer) and this
   * one is the clean audience screen; single-screen presenting leaves it undefined.
   */
  dual?: boolean;
}

export interface State extends AgentState, ReviewState {
  project: string | null;
  /** design canvas or slide deck, from the project's files */
  kind: ProjectKind | null;
  /** slides: the slide on the stage */
  slide: string | null;
  /** slides: a layout opened for editing on the stage (`layouts/<id>.html`), instead of a slide */
  layout: string | null;
  /**
   * motion: the format the stage shows. Style edits in any format but the
   * primary one go to that format's `data-<format>` override.
   */
  motionView: { format: string; primary: string; scene: string | null; at: number; landed: boolean } | null;
  present: Present | null;
  health: Health | null;
  /** the AI settings dialog (components/AiSettings.tsx), opened from the launcher, the project menu and the prompt bar */
  aiSettingsOpen: boolean;
  connected: boolean;
  /** counts the outside changes to pictures and fonts, so frames drawing them ask for the new file (api.frameBase) */
  assetRev: number;
  loaded: boolean;
  files: Record<string, FileEntry>;
  drafts: Record<string, string>;
  journal: JournalEntry[];
  selection: Selection;
  /** every selected thing; `selection` is the primary (last clicked) member of it */
  selected: Sel[];
  tool: Tool;
  mode: Mode;
  /** the side pane open in the right column (inspector, data sources, code, comments), or none; see panes.ts */
  pane: PaneId | null;
  /** the conversation column on the left, open beside the kind's own list and the right pane */
  chatOpen: boolean;
  panelTab: 'props' | 'code' | 'tweaks' | 'theme';
  /** what the runtime measured about the selected element */
  inspect: Inspect | null;
  /** the last content scale applied to a selection; the inspector shows its percentage */
  lastScale: { key: string; kx: number; ky: number } | null;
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
  journalOpen: boolean;
  /** the "Keyboard shortcuts" dialog */
  shortcutsOpen: boolean;
  /** the project-wide search dialog (components/Search.tsx), opened with Cmd/Ctrl+K or the bar's button */
  searchOpen: boolean;
  /** "Send to…": the page being sent and the kind it is going to (components/SendTo.tsx) */
  send: { page: string; to: 'slides' | 'motion' | 'design' } | null;
  /** the project-level version history dialog every kind opens from the project menu (.design/version-history.md) */
  versionsOpen: boolean;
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
  slide: null,
  layout: null,
  motionView: null,
  present: null,
  health: null,
  aiSettingsOpen: false,
  connected: false,
  assetRev: 0,
  loaded: false,
  files: {},
  drafts: {},
  journal: [],
  selection: null,
  selected: [],
  tool: 'select',
  mode: 'edit',
  pane: null,
  chatOpen: false,
  panelTab: 'props',
  inspect: null,
  lastScale: null,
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
  journalOpen: false,
  shortcutsOpen: false,
  searchOpen: false,
  send: null,
  versionsOpen: false,
  view: { x: 80, y: 120, zoom: 0.5 },
  viewport: { w: 1000, h: 700 },
  runtimeErrors: {},
  jqDraft: '',
  ...agentInitial(),
  ...reviewInitial(),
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

const docCache = new Map<string, DcDoc>();
/** Parsed artboard source, cached by content (selectors run on every pan and zoom). */
export function parsed(src: string): DcDoc {
  let d = docCache.get(src);
  if (!d) {
    d = parseDc(src);
    if (docCache.size > 32) docCache.delete(docCache.keys().next().value!);
    docCache.set(src, d);
  }
  return d;
}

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

let stopEvents: (() => void) | null = null;

export async function openProject(name: string): Promise<void> {
  stopEvents?.();
  // an address from an older version names the project as it was named then: the server answers to
  // it, and the address is brought up to date once the project is open
  void api.resolve(name).then((r) => {
    if (r.name === name || new URLSearchParams(location.search).get('p') !== name) return;
    const q = new URLSearchParams(location.search);
    q.set('p', r.name);
    history.replaceState(history.state, '', `${location.pathname}?${q}${location.hash}`);
  }, () => {});
  clearPointers();
  set({ project: name, loaded: false, files: {}, drafts: {}, journal: [], selection: null, selected: [], lastScale: null, moveDrag: null, moveMenu: null, undo: [], redo: [], cropping: null, ...agentReset(), remarks: readRemarks(name), remarkFocus: null, slide: null, layout: null, present: null, motionView: null, send: null });
  const [{ files }, journal, conversation, turns] = await Promise.all([api.files(name), api.journal(name), api.conversation(name).catch(() => null), api.transcript(name).catch(() => [] as Turn[])]);
  const entries: Record<string, FileEntry> = {};
  for (const [path, st] of Object.entries(files)) entries[path] = { server: st, pending: [] };
  const kind = projectKind(Object.keys(files));
  const pane = kind ? initialPane(kind) : null;
  set((s) => ({ files: entries, journal, loaded: true, kind, pane, chatOpen: kind ? initialChatOpen(kind, pane) : false, shortcutsOpen: false, searchOpen: false, versionsOpen: false, conversation: s.conversation ?? conversation, turns }));
  if (kind === 'slides') {
    const ids = slideIds(get());
    const want = new URLSearchParams(location.search).get('s');
    const wantLayout = new URLSearchParams(location.search).get('l');
    const deck = deckOf(get());
    const layout = wantLayout && deck.layouts?.[wantLayout] && Object.keys(files).includes(`layouts/${wantLayout}.html`) ? wantLayout : null;
    set({ slide: want && ids.includes(want) ? want : ids[0] ?? null, layout });
  }
  stopEvents = api.events(name, onEvent, (st) => set({ connected: st === 'open' }));
  // a deck just converted into this piece leaves its summary for this first look (the page reloads on open)
  try {
    const converted = sessionStorage.getItem('dc.convertToast');
    if (converted) {
      sessionStorage.removeItem('dc.convertToast');
      toast(converted);
    }
  } catch {
    // private mode: nothing was remembered
  }
}

let assetTimer: ReturnType<typeof setTimeout> | undefined;
/** An import or an agent can touch many pictures in a burst; the frames redraw once after it. */
function bumpAssetRev(): void {
  clearTimeout(assetTimer);
  assetTimer = setTimeout(() => set((s) => ({ assetRev: s.assetRev + 1 })), 150);
}

function onEvent(e: ServerEvent): void {
  if (e.type === 'file') {
    const was = get().files[e.path]?.server;
    // someone else's write: their pointer goes to what it changed (before the views take the new text in)
    const who = was?.version === e.version ? null : participantOf(e.actor, e.by, CLIENT_ID);
    if (who) pointChange(who, e.path, was?.content, e.content);
    set((s) => {
      const cur = s.files[e.path];
      if (cur?.server?.version === e.version) return {};
      const files = { ...s.files, [e.path]: { server: { content: e.content, version: e.version }, pending: cur?.pending ?? [] } };
      const run = e.actor === 'claude' ? creditedRun(s.delegates) : -1;
      if (run < 0) return { files };
      // remember the file as it was before this run first touched it, so the run can be undone
      const delegates = [...s.delegates];
      const d = { ...delegates[run] };
      if (!(e.path in d.before)) d.before = { ...d.before, [e.path]: cur?.server?.content ?? null };
      d.after = { ...d.after, [e.path]: e.content };
      if (!d.files.includes(e.path)) d.files = [...d.files, e.path];
      delegates[run] = d;
      return { files, delegates };
    });
  } else if (e.type === 'delete') {
    set((s) => {
      const files = { ...s.files };
      delete files[e.path];
      return { files };
    });
  } else if (e.type === 'assets') {
    void import('./components/ds/ds').then((m) => m.assetsChanged());
    if (e.path && !isDataPath(e.path)) bumpAssetRev();
    if (get().kind === 'dashboard') void import('./components/dash/dash').then((m) => m.dataChanged(e.path));
  } else if (e.type === 'entries') {
    // a file the editor does not track (a tool's data beside the project's files): the files pane re-lists
    bumpAssetRev();
  } else if (e.type === 'pointer') {
    showPointer(e.participant, e.target);
  } else if (e.type === 'journal') {
    set((s) => (s.journal.some((j) => j.id === e.entry.id) ? {} : { journal: [...s.journal, e.entry].slice(-500) }));
  } else if (e.type === 'delegate') {
    const now = Date.now();
    set((s) => delegateEventPatch(s, e, now));
    if (e.state === 'done' || e.state === 'error' || e.state === 'stopped') {
      const d = get().delegates.find((x) => x.id === e.id);
      if (d) endTurn(turnOfDelegate(d));
    }
    if (e.state === 'done' || e.state === 'error') {
      const ok = e.state === 'done';
      if (get().fast.status === 'delegated') setFastDone(ok);
      // the feed above the prompt already says so; a toast is for when no feed is on screen
      if (!get().feeds) toast(ok ? t('app.delegate.done', { text: (e.text ?? '').slice(0, 120) }) : t('app.delegate.failed', { text: (e.text ?? '').slice(0, 200) }), ok ? 'info' : 'error');
    }
  }
}

/** A setting changed by hand: Claude Code hears of it with the next request, and the bar offers a follow-up when the change is worth one. */
export function recordChange(change: ConfigChange, offer = true): void {
  set((s) => {
    const scope = changeScope(change);
    const same = (c: ConfigChange) => changeScope(c) === scope;
    const before = s.changes.find(same);
    const merged = mergeChange(before, change);
    const rest = s.changes.filter((c) => !same(c));
    // edits to tokens come in streams: the offer shows for the first one since Claude last ran, and a dismissal holds
    const quiet = isStream(change) && !!before;
    const offered = !!merged && offer && !quiet && !!followUpFor(merged);
    return {
      changes: (merged ? [...rest, merged] : rest).slice(-20),
      followUp: offered ? merged : s.followUp && same(s.followUp) ? (quiet ? merged : null) : s.followUp,
      // the offer is the point of the change: show it even to a bar folded to its pill (the folded preference stays)
      ...(offered ? { barCollapsed: false } : {}),
    };
  });
}

/** A change that no longer holds (a design system taken out again): neither the offer nor the report of it stays. */
export function forgetChange(scope: string): void {
  set((s) => ({ changes: s.changes.filter((c) => changeScope(c) !== scope), followUp: s.followUp && changeScope(s.followUp) === scope ? null : s.followUp }));
}

export function dismissFollowUp(): void {
  set({ followUp: null });
}

export function setBarCollapsed(on: boolean): void {
  writePref('dc.barCollapsed', on ? '1' : '0');
  set({ barCollapsed: on, historyOpen: false });
}

const endTurn = (turn: Turn): void => set((s) => endTurnPatch(s, turn));

// a fast-model request is one store value; when it ends it becomes a turn, kept here and by the server
const settled = new Set<number>();
useStore.subscribe((s, prev) => {
  if (s.fast === prev.fast || !s.fast.startedAt) return;
  // a hand-over to Claude Code is Claude Code's turn, not the fast model's
  if (s.fast.status === 'delegated') settled.add(s.fast.startedAt);
  if (s.fast.status !== 'done' && s.fast.status !== 'error') return;
  if (settled.has(s.fast.startedAt)) return;
  const turn = turnOfFast(s.fast);
  if (!turn) return;
  settled.add(s.fast.startedAt);
  endTurn(turn);
  if (s.project) api.keepTurn(s.project, turn);
});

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
  const d = get().delegates.find((x) => x.id === id);
  if (!d || d.undone) return;
  for (const [file, after] of Object.entries(d.after)) {
    const before = d.before[file];
    if (before === null) void deleteFile(file);
    else if (before !== undefined) edit(file, (src) => rebaseSwap(src, after, before), { actor: 'undo', summary: t('app.journal.undoClaude'), undoable: false });
  }
  set((s) => ({ delegates: s.delegates.map((x) => (x.id === id ? { ...x, undone: true } : x)) }));
}

// remember which pane is open, per kind and browser; the conversation is one setting for every kind
useStore.subscribe((st, prev) => {
  if (st.kind && st.kind === prev.kind && st.pane !== prev.pane) rememberPane(st.kind, st.pane);
  if (st.chatOpen !== prev.chatOpen) rememberChat(st.chatOpen);
});

/** Open or close the conversation column on the left; a window too narrow to hold it stays closed. */
export function toggleChat(): void {
  useStore.setState((s) => {
    if (!s.kind) return {};
    if (s.chatOpen) return { chatOpen: false };
    // opening reads the record and may bring a new result; it is on screen from now on
    return chatFits(s.kind, s.pane) ? { chatOpen: true, chatNote: null } : {};
  });
}

/** Show a pane (a request, a link from a file chip or a comment): never closes it. */
export function openPane(id: PaneId): void {
  useStore.setState((s) => (s.kind && KIND_PANE_IDS[s.kind].includes(id) ? { pane: id } : {}));
}

/** Open a pane, or close it when it is the one open. */
export function togglePane(id: PaneId): void {
  // leaving a review brings the inspector back: it is the mode that was put on top of it
  useStore.setState((s) => (s.kind && KIND_PANE_IDS[s.kind].includes(id) ? { pane: s.pane === id ? (id === 'review' ? 'inspector' : null) : id } : {}));
}

/**
 * A single selection is a set of one: whenever a piece of code sets `selection`
 * alone (an older command, a paste, a new artboard), the set collapses to it.
 * The multi-select helpers (selection.ts) set both at once, so the primary is
 * already in the set and nothing changes here.
 */
useStore.subscribe((s, prev) => {
  if (s.selection === prev.selection) return;
  if (!s.selection) {
    if (s.selected.length) useStore.setState({ selected: [] });
    return;
  }
  if (!s.selected.some((x) => sameSel(x, s.selection))) useStore.setState({ selected: [s.selection] });
});
