import { create } from 'zustand';
import { initialChatOpen, initialPane, initialPanelTab, type PaneId, type PanelTab } from '../panes';
import { turnOfDelegate } from '../turnsCore';
import { readRemarks, reviewInitial, type ReviewState } from './review';
import { agentInitial, agentReset, delegateEventPatch, endTurnPatch, type AgentState, type DelegateState } from './agent';
import { openProjectIn, type ProjectCtx } from './project';
import { assetsInitial, bumpAssetRev, type AssetsCtx, type AssetsState } from './assets';
import { handleEvent, type EventCtx } from './events';
import { selectionInitial, watchSelection, type SelectionCtx, type SelectionState, type MoveDrag } from './selection';
import { dismissFollowUpIn, forgetChangeIn, openChatAtIn, openPaneIn, recordChangeIn, setBarCollapsedIn, toggleChatIn, togglePaneIn, watchPanes, type RequestCtx } from './request';
import { uiInitial, type UiState } from './ui';
import { slidesInitial, type SlidesState } from '../components/slides/state';
import { motionInitial, type MotionState } from '../components/motion/state';
import type { CanvasJson, DeckJson, ConfigChange, Turn } from '@dc/core';
import type { ServerEvent } from '../api';
import { canvasOf, deckOf, projectInitial, slideIds, type ProjectState } from './files';
export { canvasOf, deckOf, display, slideIds, type Pending, type FileEntry } from './files';
import { clearPointers, pointChange, showPointer } from '../pointers';
import { emitAssetsChanged, emitDataChanged } from '../fileEvents';
export { parsed } from '../parseDoc';
import { toast as showToast } from '../toasts';
export { toast } from '../toasts';
export { sameSel, selKey } from './selection';
export type { MoveDrag, Sel, Selection, Tool } from './selection';

export interface State extends ProjectState, AgentState, ReviewState, UiState, SlidesState, MotionState, AssetsState, SelectionState {
  /** the side pane open in the right column (inspector, data sources, code, comments), or none; see panes.ts */
  pane: PaneId | null;
  /** the conversation column on the left, open beside the kind's own list and the right pane */
  chatOpen: boolean;
  panelTab: PanelTab;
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
}

export const useStore = create<State>(() => ({
  ...projectInitial(),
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
}));

const get = useStore.getState;
const set = useStore.setState;

// ----------------------------------------------------------------- reading

export function useDeck(): DeckJson {
  return useStore((s) => deckOf(s));
}

export function useSlideIds(): string[] {
  return useStore((s) => slideIds(s));
}

export function useCanvas(): CanvasJson {
  return useStore((s) => canvasOf(s));
}

// ----------------------------------------------------------------- loading

const projectCtx: ProjectCtx = {
  get, set, toast: showToast,
  onEvent: (e) => onEvent(e),
  agentReset, remarks: readRemarks, clearPointers,
  initialPane, initialPanelTab, initialChatOpen,
};

export const openProject = (name: string): Promise<void> => openProjectIn(name, projectCtx);

const assetsCtx: AssetsCtx = {
  bump: () => set((s) => ({ assetRev: s.assetRev + 1 })),
};

const eventCtx: EventCtx = {
  get: () => get(),
  set: (patch) => set(patch as Partial<State>),
  update: (fn) => set((s) => fn(s) as Partial<State>),
  toast: (text, kind) => showToast(text, kind),
  delegatePatch: (s, e, now) => delegateEventPatch(s as unknown as AgentState, e, now),
  endTurn: (d) => endTurn(turnOfDelegate(d as unknown as DelegateState)),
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
  endTurn: (turn) => endTurn(turn),
};

/** The run a Claude write belongs to: the newest one running, or one that ended a moment ago (its last writes arrive late). */
function creditedRun(list: DelegateState[]): number {
  for (let i = list.length - 1; i >= 0; i--) {
    const d = list[i];
    if (d.state === 'start' || d.state === 'progress' || (d.endedAt && Date.now() - d.endedAt < 2000)) return i;
  }
  return -1;
}

// remember which pane is open, per kind and browser; the conversation is one setting for every kind
watchPanes(requestCtx);

/** Open or close the conversation column on the left; a window too narrow to hold it stays closed. */
export function toggleChat(): void {
  toggleChatIn(requestCtx);
}

/** Open the conversation column at one turn (a record in the bottom feed, a history row): detail is read there. */
export function openChatAt(turn: string): void {
  openChatAtIn(turn, requestCtx);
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
