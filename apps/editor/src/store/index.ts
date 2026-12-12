import { create } from 'zustand';
import { initialChatOpen, initialPane, initialPanelTab, type PaneId, type PanelTab } from '../panes';
import { turnOfDelegate } from '../turnsCore';
import { readRemarks, reviewInitial, type ReviewState } from './review';
import { agentInitial, agentReset, delegateEventPatch, endTurnPatch, type AgentState, type DelegateState } from './agent';
import { openProjectIn, type ProjectCtx } from './project';
import { assetsInitial, bumpAssetRev, type AssetsCtx, type AssetsState } from './assets';
import { handleEvent, type EventCtx } from './events';
import { canvasInitial, type CanvasState } from './canvas';
import { selectionInitial, watchSelection, type SelectionCtx, type SelectionState } from './selection';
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
export type { MoveDrag } from './canvas';
export type { Sel, Selection, Tool } from './selection';

export interface State extends ProjectState, AgentState, ReviewState, UiState, SlidesState, MotionState, AssetsState, CanvasState, SelectionState {
  /** the side pane open in the right column (inspector, data sources, code, comments), or none; see panes.ts */
  pane: PaneId | null;
  /** the conversation column on the left, open beside the kind's own list and the right pane */
  chatOpen: boolean;
  panelTab: PanelTab;
  /** jQuery typed by hand in the Code tab (also filled from the run feed) */
  jqDraft: string;
}

export const useStore = create<State>(() => ({
  ...projectInitial(),
  pane: null,
  chatOpen: false,
  panelTab: 'props',
  ...canvasInitial(),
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
