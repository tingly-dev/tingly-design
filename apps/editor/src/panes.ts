import type { ProjectKind } from '@dc/core';
import { readPref, writePref } from './local';
import { builtinEnabled, host } from './sdk/runtime';
import { sideWidth, type SideId } from './sideWidth';

/**
 * The panes a kind's editor can open in its right column: at most one at a time. `chat` is the
 * conversation, the Agent tab of that column (.design/chat-panel.md).
 */
export type PaneId = 'inspector' | 'review' | 'sources' | 'files' | 'comments' | 'chat';

/** The views inside the right column's inspector: one tab each (.design/right-panel.md). */
export type PanelTab = 'props' | 'files' | 'content' | 'effects';

/**
 * Which of its own panes a kind has. The state is one value in the store (`pane`), remembered per
 * kind in this browser: what a person closed stays closed. The buttons are drawn by `TopBar` from
 * `components/panes.tsx`. The conversation is not listed: every kind has it while the built-in agent
 * is there (`paneIds`). The canvas's files list is not a pane: it is a tab of the inspector
 * (`panelTab: 'files'`, .design/files-pane.md).
 */
export const KIND_PANE_IDS: Record<ProjectKind, Exclude<PaneId, 'chat'>[]> = {
  design: ['inspector', 'review'],
  slides: ['inspector', 'review'],
  motion: ['inspector', 'review'],
  'design-system': [],
  dashboard: ['sources', 'files'],
  docs: ['comments'],
};

/**
 * The panes a kind has now: its own, without a review when there is no agent to send remarks to,
 * and the conversation (`chat`) only while the built-in agent is there. A host that turns the agent
 * off, keeps the chat itself or talks to a backend without one gets no Agent tab at all.
 */
export function paneIds(kind: ProjectKind): PaneId[] {
  const own: PaneId[] = KIND_PANE_IDS[kind].filter((id) => id !== 'review' || builtinEnabled('agent'));
  // first: a right column's tab strip scrolls when it is narrow, and the conversation must stay in sight
  // the same answer as `actionSource('chat') === 'builtin'` (sdk/actions.ts), without its import cycle
  return !host?.onOpenChat && builtinEnabled('agent') ? ['chat', ...own] : own;
}

/**
 * The tabs of a kind's right column when the inspector is not the one drawing them: a doc's
 * Comments, a dashboard's Sources and Files, and the Agent tab in every kind. Agent comes first in every
 * strip (canvas, slides and motion put it before the inspector's own tabs); a review replaces the
 * column and has no tab.
 */
export function columnPanes(kind: ProjectKind): PaneId[] {
  return paneIds(kind).filter((id) => id !== 'review' && id !== 'inspector');
}

/**
 * The pane a kind opens with when nothing was chosen: the one a project of this kind shows in its
 * right column. A design system has none.
 */
export const MAIN_PANE: Record<ProjectKind, PaneId | null> = {
  design: 'inspector',
  slides: 'inspector',
  motion: 'inspector',
  'design-system': null,
  dashboard: 'sources',
  docs: 'comments',
};

/**
 * What the work needs at least beside the kind's own left list and its docked inspector. In a host
 * slot narrower than that, the inspector (and the Agent tab with it) opens as an overlay instead.
 */
const MIN_WORK: Record<ProjectKind, number> = {
  design: 480,
  slides: 420,
  motion: 480,
  'design-system': 480,
  dashboard: 440,
  docs: 420,
};

/** The kind's own list on the left edge. */
const LEFT_COLUMN: Record<ProjectKind, SideId | null> = {
  design: null,
  slides: 'strip',
  motion: null,
  'design-system': 'dsnav',
  dashboard: null,
  docs: 'doctabs',
};

/** A docked inspector must leave the work its minimum beside the kind's own list. */
export function needsCompactInspector(kind: ProjectKind, width: number): boolean {
  const left = LEFT_COLUMN[kind];
  return MAIN_PANE[kind] === 'inspector' && width < MIN_WORK[kind] + (left ? sideWidth(left) : 0) + sideWidth('inspector');
}

const paneKey = (kind: ProjectKind) => `dc.pane.${kind}`;

/**
 * The inspector tab a project opens on. The canvas's files list used to be a pane of its own
 * (`dc.pane.design = 'files'`); it is a tab now, so that saved value opens it once.
 */
export function initialPanelTab(kind: ProjectKind): PanelTab {
  if (kind === 'design' && readPref(paneKey(kind)) === 'files') {
    // one-time: the old pane is the inspector's files tab now; later opens start on Properties
    writePref(paneKey(kind), 'inspector');
    return 'files';
  }
  return 'props';
}

/**
 * The conversation used to be a column of its own on the left (`dc.chat = 1`), and before that a
 * position of the bar (`dc.barMode = left | auto`). Either opens the Agent tab once.
 */
function takeOldChat(): boolean {
  const mode = readPref('dc.barMode');
  const old = readPref('dc.chat') === '1' || mode === 'left' || mode === 'auto';
  if (readPref('dc.chat')) writePref('dc.chat', '');
  if (mode) writePref('dc.barMode', '');
  return old;
}

/** The pane a project of this kind opens with: the one it was left with, else the kind's main pane. */
export function initialPane(kind: ProjectKind): PaneId | null {
  const ids = paneIds(kind);
  if (takeOldChat() && ids.includes('chat')) return 'chat';
  // a dashboard's Code pane is its Files tab now (.design/side-tabs.md)
  const saved = kind === 'dashboard' && readPref(paneKey(kind)) === 'code' ? 'files' : readPref(paneKey(kind));
  if (saved === 'none') return null;
  if (saved && (ids as string[]).includes(saved)) return saved as PaneId;
  // the inspector used to remember its own on / off
  if (MAIN_PANE[kind] === 'inspector') return readPref('dc.panelOpen') === '0' ? null : 'inspector';
  return MAIN_PANE[kind];
}

export function rememberPane(kind: ProjectKind, pane: PaneId | null): void {
  // a review is a mode (clicks leave remarks instead of selecting): a project never opens in it, whatever was open before
  writePref(paneKey(kind), pane === 'review' ? 'inspector' : (pane ?? 'none'));
}
