import { projectKind, type Conversation, type DeckJson, type ProjectKind, type Remark, type Turn } from '@dc/core';
import { api, type FileState, type ServerEvent } from '../api';

/**
 * Opening a project: the address, the cleared stage, the files / journal / transcript load, the
 * resulting kind and panes, a deck's wanted slide, and the server-event subscription. The store
 * supplies `get`, `set`, `toast`, the two deck selectors and the event handler as `ProjectCtx`, so
 * this module never imports `store.ts` and the loading and reset order stays exactly as it was.
 */

/** What this module reads or sets through the store; only the fields opening touches. */
export interface ProjectState {
  conversation: Conversation | null;
  turns: Turn[];
}

export interface ProjectCtx {
  get(): ProjectState;
  set(patch: Record<string, unknown>): void;
  update(fn: (s: ProjectState) => Record<string, unknown>): void;
  toast(text: string): void;
  slideIds(s: ProjectState): string[];
  deckOf(s: ProjectState): DeckJson;
  onEvent(e: ServerEvent): void;
  /** the fields a newly opened project starts from, and the remarks this browser keeps for it */
  agentReset(): Record<string, unknown>;
  remarks(name: string): Remark[];
  clearPointers(): void;
  initialPane(kind: ProjectKind): string | null;
  /** the inspector tab the project opens on (the files list used to be a pane of its own) */
  initialPanelTab(kind: ProjectKind): string;
  initialChatOpen(kind: ProjectKind, pane: string | null): boolean;
}

let stopEvents: (() => void) | null = null;

export async function openProjectIn(name: string, ctx: ProjectCtx): Promise<void> {
  stopEvents?.();
  // an address from an older version names the project as it was named then: the server answers to
  // it, and the address is brought up to date once the project is open
  void api.resolve(name).then((r) => {
    if (r.name === name || new URLSearchParams(location.search).get('p') !== name) return;
    const q = new URLSearchParams(location.search);
    q.set('p', r.name);
    history.replaceState(history.state, '', `${location.pathname}?${q}${location.hash}`);
  }, () => {});
  ctx.clearPointers();
  ctx.set({ project: name, loaded: false, files: {}, drafts: {}, previewEdits: {}, journal: [], selection: null, selected: [], lastScale: null, moveDrag: null, moveMenu: null, undo: [], redo: [], cropping: null, ...ctx.agentReset(), remarks: ctx.remarks(name), remarkFocus: null, slide: null, layout: null, present: null, motionView: null, send: null });
  const [{ files }, journal, conversation, turns] = await Promise.all([api.files(name), api.journal(name), api.conversation(name).catch(() => null), api.transcript(name).catch(() => [] as Turn[])]);
  const entries: Record<string, { server: FileState | null; pending: unknown[] }> = {};
  for (const [path, st] of Object.entries(files)) entries[path] = { server: st, pending: [] };
  const kind = projectKind(Object.keys(files));
  // read the saved tab before initialPane settles the pane (an old `files` pane becomes its tab once)
  const panelTab = kind ? ctx.initialPanelTab(kind) : 'props';
  const pane = kind ? ctx.initialPane(kind) : null;
  ctx.update((s) => ({ files: entries, journal, loaded: true, kind, pane, panelTab, chatOpen: kind ? ctx.initialChatOpen(kind, pane) : false, shortcutsOpen: false, searchOpen: false, versionsOpen: false, conversation: s.conversation ?? conversation, turns }));
  if (kind === 'slides') {
    const ids = ctx.slideIds(ctx.get());
    const want = new URLSearchParams(location.search).get('s');
    const wantLayout = new URLSearchParams(location.search).get('l');
    const deck = ctx.deckOf(ctx.get());
    const layout = wantLayout && deck.layouts?.[wantLayout] && Object.keys(files).includes(`layouts/${wantLayout}.html`) ? wantLayout : null;
    ctx.set({ slide: want && ids.includes(want) ? want : ids[0] ?? null, layout });
  }
  stopEvents = api.events(name, ctx.onEvent, (st) => ctx.set({ connected: st === 'open' }));
  // a deck just converted into this piece leaves its summary for this first look (the page reloads on open)
  try {
    const converted = sessionStorage.getItem('dc.convertToast');
    if (converted) {
      sessionStorage.removeItem('dc.convertToast');
      ctx.toast(converted);
    }
  } catch {
    // private mode: nothing was remembered
  }
}
