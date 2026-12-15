import type { ProjectKind } from '@dc/core';

/**
 * The keys each kind answers to, as data, so the one dialog behind "Keyboard shortcuts" (the "more"
 * menu, or `?`) and the line in an inspector's empty state say the same thing. The handlers stay where
 * the keys are caught (`shortcuts.ts`, the motion player, a field); a key added there gets its row here,
 * with the words in `common.shortcut.<id>`.
 */
export const SHORTCUT_IDS = [
  'undo',
  'redo',
  'help',
  'search',
  'pane',
  'tools',
  'scale',
  'zoomFit',
  'zoomSelection',
  'zoom',
  'duplicate',
  'selectAll',
  'multiSelect',
  'nudge',
  'group',
  'clipboard',
  'delete',
  'order',
  'moveToBoard',
  'parent',
  'deselect',
  'slideStep',
  'slideNew',
  'present',
  'presentHere',
  'presentPresenter',
  'presentNext',
  'presentBack',
  'presentFirst',
  'presentJump',
  'presentBlack',
  'presentFull',
  'presentNotes',
  'presentHelp',
  'presentExit',
  'play',
  'frameStep',
  'section',
  'docBlock',
  'docBlockPick',
  'docComment',
  'docCommentCancel',
  'dashData',
  'dashSave',
  'dsApply',
  'dsRevert',
  'versions',
] as const;
export type ShortcutId = (typeof SHORTCUT_IDS)[number];

export interface Shortcut {
  id: ShortcutId;
  keys: string;
  /** one of the few shown in an inspector's empty state; the dialog lists them all */
  top?: boolean;
}

/** Keys that work in every kind (the store's undo covers each file a kind writes). */
export const COMMON_SHORTCUTS: Shortcut[] = [
  { id: 'undo', keys: '⌘Z' },
  { id: 'redo', keys: '⇧⌘Z' },
  { id: 'search', keys: '⌘K / Ctrl K', top: true },
  { id: 'versions', keys: '⇧⌘H' },
  { id: 'help', keys: '?' },
];

const PANE: Shortcut = { id: 'pane', keys: '⌘\\' };
const SELECTION: Shortcut[] = [
  { id: 'duplicate', keys: '⌘D', top: true },
  { id: 'selectAll', keys: '⌘A' },
  { id: 'multiSelect', keys: '⇧ / ⌘ + click, drag on empty' },
  { id: 'nudge', keys: '← ↑ → ↓ (⇧ 10px)' },
  { id: 'delete', keys: '⌫', top: true },
  { id: 'parent', keys: '⇧↵ / ↵', top: true },
];

export const KIND_SHORTCUTS: Record<ProjectKind, Shortcut[]> = {
  design: [
    { id: 'tools', keys: 'V H T A N P R O L', top: true },
    { id: 'scale', keys: 'K', top: true },
    { id: 'zoomFit', keys: '⇧1', top: true },
    { id: 'zoomSelection', keys: '⇧2', top: true },
    { id: 'zoom', keys: '⌘+ ⌘− ⌘0' },
    ...SELECTION,
    { id: 'group', keys: '⌘G / ⇧⌘G' },
    { id: 'clipboard', keys: '⌘C ⌘X ⌘V' },
    { id: 'order', keys: '[ ] · ⌥↑ ⌥↓' },
    { id: 'moveToBoard', keys: 'M' },
    { id: 'section', keys: '⇧S' },
    { id: 'presentFull', keys: 'F' },
    { id: 'deselect', keys: 'Esc', top: true },
    PANE,
  ],
  slides: [
    { id: 'slideStep', keys: '↑ ↓ PgUp PgDn', top: true },
    { id: 'slideNew', keys: '⇧⌘N', top: true },
    ...SELECTION,
    { id: 'present', keys: 'F5', top: true },
    { id: 'presentHere', keys: '⇧F5' },
    { id: 'presentPresenter', keys: 'F6' },
    { id: 'presentNext', keys: '→ ↓ PgDn Space ↵' },
    { id: 'presentBack', keys: '← ↑ PgUp ⌫' },
    { id: 'presentFirst', keys: 'Home End' },
    { id: 'presentJump', keys: '1–9 ↵' },
    { id: 'presentBlack', keys: 'B' },
    { id: 'presentFull', keys: 'F' },
    { id: 'presentNotes', keys: 'N S' },
    { id: 'presentHelp', keys: '?' },
    { id: 'presentExit', keys: 'Esc' },
    PANE,
  ],
  motion: [{ id: 'play', keys: 'Space', top: true }, { id: 'frameStep', keys: '← →', top: true }, ...SELECTION, { id: 'deselect', keys: 'Esc', top: true }, PANE],
  docs: [
    { id: 'docBlock', keys: '/' },
    { id: 'docBlockPick', keys: '↑ ↓ ↵' },
    { id: 'docComment', keys: '⌘↵' },
    { id: 'docCommentCancel', keys: 'Esc' },
  ],
  dashboard: [
    { id: 'dashData', keys: 'Esc' },
    { id: 'dashSave', keys: '⌘S' },
  ],
  'design-system': [
    { id: 'dsApply', keys: '↵' },
    { id: 'dsRevert', keys: 'Esc' },
  ],
};
