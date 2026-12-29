import { create } from 'zustand';
import {
  buildSearchIndex,
  groupHits,
  noteBox,
  sceneFile,
  searchIndex,
  type SearchEntry,
  type SearchFile,
  type SearchGroup,
  type SearchHit,
} from '@dc/core';
import { api } from './api';
import { editorBody, portalContainer } from './sdk/runtime';
import { canvasOf, display, openPane, useStore } from './store';
import { readPref, writePref } from './local';
import { fitTo, focusBoard } from './components/canvas/view';
import { openTab, requestDocReveal, docFocus } from './components/docs/docs';
import { motionLocator } from './components/motion/motion';
import { useDash } from './components/dash/dash';
import { dsViewId, useDsView } from './components/ds/ds';

/**
 * The editor's half of project-wide search (.design/search.md): the index built
 * from the files the editor already holds, the file list the server lists, the
 * recent jumps this browser remembers, and the jump into each kind's editor.
 * The dialog is `components/Search.tsx`.
 */

/** Everything the search can read: the project's text files, plus the folder's files for names. */
interface IndexCache {
  project: string;
  files: unknown;
  drafts: unknown;
  disk: SearchFile[];
  index: SearchEntry[];
  /** how long the build took, in ms (kept for the first-screen budget) */
  ms: number;
  failed: boolean;
}

let cache: IndexCache | null = null;

/** The files the server lists under the project folder, for names a text file does not hold (an upload, a tool's file). */
export const useSearchFiles = create<{ project: string | null; files: SearchFile[]; loading: boolean; failed: boolean; load: (p: string) => void }>((set, get) => ({
  project: null,
  files: [],
  loading: false,
  failed: false,
  load: (p) => {
    const s = get();
    if (s.project === p && (s.loading || s.files.length)) return;
    set({ project: p, files: [], loading: true, failed: false });
    api.entries(p).then(
      (r) => {
        if (get().project !== p) return;
        set({ files: r.entries.map((e) => ({ path: e.path })), loading: false });
      },
      () => {
        if (get().project === p) set({ loading: false, failed: true });
      },
    );
  },
}));

/** Build (or reuse) the index for the open project. `ms` is the build's cost; `built` says it happened now. */
export function projectIndex(): { index: SearchEntry[]; ms: number; failed: boolean; built: boolean } {
  const s = useStore.getState();
  if (!s.project) return { index: [], ms: 0, failed: false, built: false };
  const disk = useSearchFiles.getState().project === s.project ? useSearchFiles.getState().files : [];
  if (cache && cache.project === s.project && cache.files === s.files && cache.drafts === s.drafts && cache.disk === disk)
    return { index: cache.index, ms: cache.ms, failed: cache.failed, built: false };
  const t0 = performance.now();
  const texts: Record<string, string> = {};
  try {
    for (const path of Object.keys(s.files)) {
      const text = display(s, path);
      if (text !== undefined) texts[path] = text;
    }
    const index = buildSearchIndex(s.kind, texts, disk);
    cache = { project: s.project, files: s.files, drafts: s.drafts, disk, index, ms: performance.now() - t0, failed: false };
  } catch {
    cache = { project: s.project, files: s.files, drafts: s.drafts, disk, index: [], ms: performance.now() - t0, failed: true };
  }
  return { index: cache.index, ms: cache.ms, failed: cache.failed, built: true };
}

/** Forget the index (the Retry button after a failure, or a project changed under it). */
export function resetSearchIndex(): void {
  cache = null;
}

// ------------------------------------------------------------------ recent

interface Recent {
  group: SearchGroup;
  key: string;
  title: string;
  sub?: string;
  file?: string;
  page?: string;
  tid?: number;
  note?: string;
}

const RECENT_MAX = 8;
const recentKey = (project: string) => `dc.search.recent.${project}`;

function readRecent(project: string): Recent[] {
  try {
    const list = JSON.parse(readPref(recentKey(project)) || '[]') as Recent[];
    return Array.isArray(list) ? list.filter((r) => r && typeof r.key === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

/** Remember a jump as the next empty-query list's first item. */
export function rememberRecent(project: string, hit: SearchHit): void {
  const e = hit.entry;
  const rec: Recent = { group: e.group, key: e.key, title: e.title, sub: e.sub, file: e.file, page: e.page, tid: e.tid, note: e.note };
  const list = [rec, ...readRecent(project).filter((r) => r.key !== rec.key || r.group !== rec.group)].slice(0, RECENT_MAX);
  writePref(recentKey(project), JSON.stringify(list));
}

/**
 * What an empty query shows: the projects this browser remembers jumping to, then the files the
 * journal says were edited recently, mapped onto the index so the labels are current.
 */
export function recentHits(index: SearchEntry[], project: string): SearchHit[] {
  const out: SearchHit[] = [];
  const seen = new Set<string>();
  const push = (e: SearchEntry) => {
    const k = `${e.group}:${e.key}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ group: e.group, entry: e, snippet: '', ranges: [], titleRanges: [], score: 0 });
  };
  for (const r of readRecent(project)) {
    const e = index.find((x) => x.group === r.group && x.key === r.key);
    push(e ?? { group: r.group, key: r.key, title: r.title, sub: r.sub, text: '', file: r.file, page: r.page, tid: r.tid, note: r.note });
    if (out.length >= RECENT_MAX) return out;
  }
  for (const j of [...useStore.getState().journal].reverse()) {
    const e = index.find((x) => x.file === j.file && x.group !== 'files') ?? index.find((x) => x.file === j.file);
    if (e) push(e);
    if (out.length >= RECENT_MAX) break;
  }
  return out;
}

/** Hits and their groups for a query; the empty query asks for the recent list instead. */
export function runSearch(query: string): { hits: SearchHit[]; groups: { group: SearchGroup; hits: SearchHit[] }[] } {
  const s = useStore.getState();
  const { index } = projectIndex();
  const hits = query.trim() ? searchIndex(index, query) : s.project ? recentHits(index, s.project) : [];
  return { hits, groups: groupHits(hits) };
}

// ------------------------------------------------------------------ opening

/** Open the search dialog (Cmd/Ctrl+K, the bar's button). Never over another dialog or in the launcher. */
export function openSearch(): void {
  const s = useStore.getState();
  if (!s.kind || s.present) return;
  // another of the editor's dialogs is open; a host's own beside an embedded editor does not count
  if (portalContainer().querySelector('[role=dialog]') || editorBody().querySelector('[role=dialog]')) return;
  useStore.setState({ searchOpen: true });
}

export function closeSearch(): void {
  useStore.setState({ searchOpen: false });
}

/** Move focus back into the editor after a jump (the dialog's own restore should not land nowhere). */
export function focusEditor(): void {
  requestAnimationFrame(() => {
    const s = useStore.getState();
    if (s.kind === 'docs') {
      docFocus.current?.();
      return;
    }
    const frame = document.querySelector<HTMLElement>('.sframe iframe, .board iframe, .mboard iframe, .dashframe iframe');
    if (frame) frame.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  });
}

/**
 * Go to what a result names: the doc tab and the words, the slide and element, the canvas page,
 * artboard or note, the motion scene at its start, the design-system view, the dashboard's page or
 * dataset. Files are opened by the dialog itself (a preview), so they never arrive here.
 */
export function jumpTo(hit: SearchHit, query = ''): void {
  const e = hit.entry;
  const s = useStore.getState();
  switch (e.group) {
    case 'docs': {
      if (!e.page) return;
      openTab(e.page);
      // the first word of the query that lives in the body, for the editor to select and scroll to
      const term = query.trim().split(/\s+/).find((w) => w && e.text.toLowerCase().includes(w.toLowerCase())) ?? '';
      if (term) requestDocReveal(e.page, term);
      return;
    }
    case 'slides': {
      if (!e.page) return;
      useStore.setState({ slide: e.page, ...(e.tid !== undefined && e.file ? { selection: { kind: 'el', file: e.file, tid: e.tid } } : {}) });
      return;
    }
    case 'canvas': {
      if (e.note) {
        const c = canvasOf(s);
        const n = c.notes[e.note];
        if (!n) return;
        useStore.setState({ page: n.page ?? '', selection: { kind: 'note', id: e.note } });
        const b = noteBox(n);
        fitTo({ x: b.x, y: b.y, w: Math.max(b.w, 200), h: Math.max(b.h, 120) }, 120);
        return;
      }
      if (!e.page) return;
      focusBoard(e.page);
      if (e.tid !== undefined) useStore.setState({ selection: { kind: 'el', file: e.page, tid: e.tid } });
      return;
    }
    case 'motion': {
      if (!e.page) return;
      motionLocator.current?.(sceneFile(e.page));
      if (e.tid !== undefined) useStore.setState({ selection: { kind: 'el', file: sceneFile(e.page), tid: e.tid } });
      return;
    }
    case 'design-system': {
      useDsView.setState({ view: dsViewId(e.page) ?? 'overview' });
      return;
    }
    case 'dashboard': {
      if (e.page) {
        useDash.setState({ open: e.page });
        openPane('sources');
      } else openPane('files');
      return;
    }
    default:
      return;
  }
}
