import { builtinEnabled, host, hostAgentSession, supports, editorQuery } from '../sdk/runtime';
import { agentApi } from '../agentApi';
import { projectKind, type ProjectKind, type Remark, type Turn } from '@dc/core';
import { api, type ServerEvent } from '../api';
import type { StoreApi } from 'zustand';
import type { CanvasState } from './canvas';
import type { ReviewState } from './review';
import type { SelectionState } from './selection';
import type { UiState } from './ui';
import type { SlidesState } from '../components/slides/state';
import type { MotionState } from '../components/motion/state';
import type { AgentState } from './agent';
import { needsCompactInspector, type PaneId, type PanelTab } from '../panes';
import { deckOf, slideIds, type ProjectState, type FileEntry } from './files';

type OpeningState = CanvasState & ProjectState & AgentState & ReviewState & SelectionState & UiState & SlidesState & MotionState;

/** Opening a project coordinates the slices in two phases: reset before I/O, install after. */
export interface ProjectCtx {
  get(): ProjectState;
  set: StoreApi<OpeningState>['setState'];
  toast(text: string): void;
  onEvent(e: ServerEvent): void;
  /** the fields a newly opened project starts from, and the remarks this browser keeps for it */
  agentReset(): Partial<AgentState>;
  remarks(name: string): Remark[];
  clearPointers(): void;
  initialPane(kind: ProjectKind): PaneId | null;
  /** the inspector tab the project opens on (the files list used to be a pane of its own) */
  initialPanelTab(kind: ProjectKind): PanelTab;
}

let stopEvents: (() => void) | null = null;

let generation = 0;
export function stopProject(): void {
  ++generation;
  stopEvents?.();
  stopEvents = null;
}

export async function openProjectIn(name: string, ctx: ProjectCtx): Promise<void> {
  stopProject();
  const current = generation;
  // an address from an older version names the project as it was named then: the server answers to
  // it, and the address is brought up to date once the project is open
  if (!host && supports('projects')) void api.resolve(name).then((r) => {
    if (generation !== current || r.name === name || editorQuery().get('p') !== name) return;
    const q = editorQuery();
    q.set('p', r.name);
    history.replaceState(history.state, '', `${location.pathname}?${q}${location.hash}`);
  }, () => {});
  ctx.clearPointers();
  ctx.set({ project: name, loaded: false, files: {}, drafts: {}, previewEdits: {}, journal: [], selection: null, selected: [], lastScale: null, moveDrag: null, moveMenu: null, undo: [], redo: [], cropping: null, ...ctx.agentReset(), remarks: ctx.remarks(name), remarkFocus: null, slide: null, layout: null, present: null, motionView: null, send: null });
  const [{ files }, journal, conversation, turns] = await Promise.all([
    api.files(name),
    supports('journal') ? api.journal(name) : [],
    builtinEnabled('agent') ? agentApi().conversation(name).catch(() => null) : null,
    builtinEnabled('agent') ? agentApi().transcript(name).catch(() => [] as Turn[]) : [],
  ]);
  if (generation !== current) return;
  const entries: Record<string, FileEntry> = {};
  for (const [path, st] of Object.entries(files)) entries[path] = { server: st, pending: [] };
  const kind = projectKind(Object.keys(files));
  // read the saved tab before initialPane settles the pane (an old `files` pane becomes its tab once)
  const panelTab = kind ? ctx.initialPanelTab(kind) : 'props';
  const compactInspector = !!host && !!kind && needsCompactInspector(kind, host.root.clientWidth);
  const pane = kind && !compactInspector ? ctx.initialPane(kind) : null;
  ctx.set((s) => ({ files: entries, journal, loaded: true, kind, pane, compactInspector, panelTab, shortcutsOpen: false, searchOpen: false, versionsOpen: false, conversation: s.conversation ?? conversation, turns }));
  if (kind === 'slides') {
    const ids = slideIds(ctx.get());
    const want = editorQuery().get('s');
    const wantLayout = editorQuery().get('l');
    const deck = deckOf(ctx.get());
    const layout = wantLayout && deck.layouts?.[wantLayout] && Object.keys(files).includes(`layouts/${wantLayout}.html`) ? wantLayout : null;
    ctx.set({ slide: want && ids.includes(want) ? want : ids[0] ?? null, layout });
  }
  const stops: (() => void)[] = [];
  if (supports('events')) {
    stops.push(api.events(name,
      (event) => { if (current === generation) ctx.onEvent(event); },
      (st) => { if (current === generation) ctx.set({ connected: st === 'open' }); }));
  } else ctx.set({ connected: true });
  // a host's own agent session reports its runs itself, in the server's `delegate` shape
  const hosted = builtinEnabled('agent') ? hostAgentSession() : undefined;
  if (hosted?.subscribe) stops.push(hosted.subscribe(name, (event) => { if (current === generation) ctx.onEvent(event); }));
  stopEvents = stops.length ? () => stops.forEach((stop) => stop()) : null;
  if (host) return;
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
