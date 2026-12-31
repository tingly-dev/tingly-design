import { create } from 'zustand';
import { initialPane, initialPanelTab } from '../panes';
import { mergeTurns, turnOfDelegate } from '../turnsCore';
import { readRemarks, reviewInitial, type ReviewState } from './review';
import { agentInitial, agentReset, endTurnPatch, type AgentState } from './agent';
import { stopProject, openProjectIn, type ProjectCtx } from './project';
import { cancelAssetRev, assetsInitial, bumpAssetRev, bumpedState, type AssetsCtx, type AssetsState } from './assets';
import { handleEvent, type EventCtx } from './events';
import { canvasInitial, type CanvasState } from './canvas';
import { selectionInitial, watchSelection, type SelectionCtx, type SelectionState } from './selection';
import { requestActions } from './request';
import { paneActions, watchPanes, uiInitial, type UiState } from './ui';
import { slidesInitial, type SlidesState } from '../components/slides/state';
import { motionInitial, type MotionState } from '../components/motion/state';
import type { CanvasJson, DeckJson } from '@dc/core';
import type { ServerEvent } from '../api';
import { canvasOf, deckOf, projectInitial, slideIds, type ProjectState } from './files';
export { canvasOf, deckOf, display, slideIds, type Pending, type FileEntry } from './files';
import { clearPointers, pointChange, showPointer, showRead } from '../pointers';
import { emitAssetsChanged, emitDataChanged } from '../fileEvents';
export { parsed } from '../parseDoc';
import { toast as showToast, useToastStore } from '../toasts';
export { toast } from '../toasts';
export { sameSel, selKey } from './selection';
export type { MoveDrag } from './canvas';
export type { Sel, Selection, Tool } from './selection';

export interface State extends ProjectState, AgentState, ReviewState, UiState, SlidesState, MotionState, AssetsState, CanvasState, SelectionState {}

export const useStore = create<State>(() => ({
  ...projectInitial(),
  ...canvasInitial(),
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
  initialPane, initialPanelTab,
};

export const openProject = (name: string): Promise<void> => openProjectIn(name, projectCtx);

export function closeProject(): void {
  stopProject();
  cancelAssetRev();
  clearPointers();
  useToastStore.setState({ toasts: [] });
  set(useStore.getInitialState(), true);
}

const assetsCtx: AssetsCtx = {
  bump: (paths) => set((s) => bumpedState(s, paths)),
};

const eventCtx: EventCtx = {
  get, set, toast: showToast,
  endTurn: (d) => {
    // joined with what the stored record has of it, for a page that opened mid-run
    set((s) => endTurnPatch(s, mergeTurns(s.turns.filter((t) => t.id === d.id), [d])[0] ?? turnOfDelegate(d)));
  },
  pointChange, showPointer, showRead, emitAssetsChanged, emitDataChanged,
  bumpAssetRev: (path) => bumpAssetRev(assetsCtx, path),
};

function onEvent(e: ServerEvent): void {
  handleEvent(e, eventCtx);
}

export const { recordChange, forgetChange, dismissFollowUp, setBarCollapsed } = requestActions(set);
export const { toggleChat, openChatAt, openPane, togglePane } = paneActions(set);
watchPanes(useStore.subscribe);

const selectionCtx: SelectionCtx = {
  get: () => get(),
  set: (patch) => set(patch),
  subscribe: (fn) => useStore.subscribe((s, prev) => fn(s, prev)),
};

watchSelection(selectionCtx);
