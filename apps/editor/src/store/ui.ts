/**
 * The editor's own panels and dialogs, shared by every kind: the AI settings dialog, the journal,
 * the keyboard-shortcuts and search dialogs, the project version history and the "Send to…" form.
 * Only their fields and initial values live here; the actions stay where they already are and write
 * the same single store, so every `useStore` read and write is unchanged.
 */

export interface UiState {
  /** the AI settings dialog (components/AiSettings.tsx), opened from the launcher, the project menu and the prompt bar */
  aiSettingsOpen: boolean;
  journalOpen: boolean;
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
    aiSettingsOpen: false,
    journalOpen: false,
    shortcutsOpen: false,
    searchOpen: false,
    send: null,
    versionsOpen: false,
  };
}
