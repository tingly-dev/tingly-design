import type { StoreApi } from 'zustand';
import type { AgentState } from './agent';
import type { ProjectState } from './files';
import { paneIds, rememberPane, type PaneId, type PanelTab } from '../panes';

type PaneState = UiState & Pick<ProjectState, 'kind'> & Pick<AgentState, 'chatNote' | 'chatFocus' | 'historyOpen'>;

export interface UiState {
  /** the pane open in the right column (inspector, data sources, code, comments, the conversation's Agent tab), or none; see panes.ts */
  pane: PaneId | null;
  /** SDK only: the inspector floats and its visibility is temporary. */
  compactInspector: boolean;
  panelTab: PanelTab;
  /** the AI settings dialog (components/AiSettings.tsx), opened from the launcher, the project menu and the prompt bar */
  aiSettingsOpen: boolean;
  journalOpen: boolean | 'stages';
  /** the "Keyboard shortcuts" dialog */
  shortcutsOpen: boolean;
  /** the project-wide search dialog (components/Search.tsx), opened with Cmd/Ctrl+K or the bar's button */
  searchOpen: boolean;
  /** "Send to…": the page being sent and the kind it is going to (components/SendTo.tsx) */
  send: { page: string; to: 'slides' | 'motion' | 'design' } | null;
  /** the project-level version history dialog every kind opens from the project menu (.design/version-history.md) */
  versionsOpen: boolean;
}

export function uiInitial(): UiState {
  return {
    pane: null,
    compactInspector: false,
    panelTab: 'props',
    aiSettingsOpen: false,
    journalOpen: false,
    shortcutsOpen: false,
    searchOpen: false,
    send: null,
    versionsOpen: false,
  };
}

// remember which pane is open, per kind and browser; the Agent tab is one of them
export function watchPanes(subscribe: StoreApi<PaneState>['subscribe']): void {
  subscribe((st, prev) => {
    if (st.kind && st.kind === prev.kind && !st.compactInspector && !prev.compactInspector && st.pane !== prev.pane) rememberPane(st.kind, st.pane);
  });
}

export function paneActions(set: StoreApi<PaneState>['setState']) {
  /** Show the conversation (the right column's Agent tab), or close the column when it is showing. */
  function toggleChat(): void {
    set((s) => {
      if (!s.kind || !paneIds(s.kind).includes('chat')) return {};
      if (s.pane === 'chat') return { pane: null };
      // opening reads the record and may bring a new result; it is on screen from now on
      return { pane: 'chat', chatNote: null };
    });
  }

  /**
   * Open the Agent tab on a turn, the bottom feed's way of handing detail over: the record scrolls
   * to that turn, and the request history above the bar closes because the bar is now in the tab.
   */
  function openChatAt(turn: string): void {
    set((s) => {
      if (!s.kind || !paneIds(s.kind).includes('chat')) return {};
      return { pane: 'chat', chatNote: null, chatFocus: turn, historyOpen: false };
    });
  }

  /** Show a pane (a request, a link from a file chip or a comment): never closes it. */
  function openPane(id: PaneId): void {
    set((s) => (s.kind && paneIds(s.kind).includes(id) ? { pane: id, ...(id === 'chat' ? { chatNote: null } : {}) } : {}));
  }

  /** Open a pane, or close it when it is the one open. */
  function togglePane(id: PaneId): void {
    // leaving a review brings the inspector back: it is the mode that was put on top of it
    set((s) => (s.kind && paneIds(s.kind).includes(id) ? { pane: s.pane === id ? (id === 'review' ? 'inspector' : null) : id, ...(id === 'chat' ? { chatNote: null } : {}) } : {}));
  }

  return { toggleChat, openChatAt, openPane, togglePane };
}
