import type { StoreApi } from 'zustand';
import type { AgentState } from './agent';
import type { ProjectState } from './files';
import { chatFits, KIND_PANE_IDS, rememberChat, rememberPane, type PaneId, type PanelTab } from '../panes';

type PaneState = UiState & Pick<ProjectState, 'kind'> & Pick<AgentState, 'chatNote' | 'chatFocus' | 'historyOpen'>;

export interface UiState {
  /** the side pane open in the right column (inspector, data sources, code, comments), or none; see panes.ts */
  pane: PaneId | null;
  /** SDK only: the inspector floats and its visibility is temporary. */
  compactInspector: boolean;
  /** the conversation column on the left, open beside the kind's own list and the right pane */
  chatOpen: boolean;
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
    chatOpen: false,
    panelTab: 'props',
    aiSettingsOpen: false,
    journalOpen: false,
    shortcutsOpen: false,
    searchOpen: false,
    send: null,
    versionsOpen: false,
  };
}

// remember which pane is open, per kind and browser; the conversation is one setting for every kind
export function watchPanes(subscribe: StoreApi<PaneState>['subscribe']): void {
  subscribe((st, prev) => {
    if (st.kind && st.kind === prev.kind && !st.compactInspector && !prev.compactInspector && st.pane !== prev.pane) rememberPane(st.kind, st.pane);
    if (st.kind && st.chatOpen !== prev.chatOpen) rememberChat(st.chatOpen);
  });
}

export function paneActions(set: StoreApi<PaneState>['setState']) {
  /** Open or close the conversation column on the left; a window too narrow to hold it stays closed. */
  function toggleChat(): void {
    set((s) => {
      if (!s.kind) return {};
      if (s.chatOpen) return { chatOpen: false };
      // opening reads the record and may bring a new result; it is on screen from now on
      return chatFits(s.kind, s.pane) ? { chatOpen: true, chatNote: null } : {};
    });
  }

  /**
   * Open the conversation column on a turn, the bottom feed's way of handing detail over:
   * the column opens (when the window holds it), the record scrolls to that turn, and the
   * request history above the bar closes because the bar is now in the column.
   */
  function openChatAt(turn: string): void {
    set((s) => {
      if (!s.kind || !chatFits(s.kind, s.pane)) return {};
      return { chatOpen: true, chatNote: null, chatFocus: turn, historyOpen: false };
    });
  }

  /** Show a pane (a request, a link from a file chip or a comment): never closes it. */
  function openPane(id: PaneId): void {
    set((s) => (s.kind && KIND_PANE_IDS[s.kind].includes(id) ? { pane: id } : {}));
  }

  /** Open a pane, or close it when it is the one open. */
  function togglePane(id: PaneId): void {
    // leaving a review brings the inspector back: it is the mode that was put on top of it
    set((s) => (s.kind && KIND_PANE_IDS[s.kind].includes(id) ? { pane: s.pane === id ? (id === 'review' ? 'inspector' : null) : id } : {}));
  }

  return { toggleChat, openChatAt, openPane, togglePane };
}
