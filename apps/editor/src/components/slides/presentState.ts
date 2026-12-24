import { t } from '../../i18n';
import { attr, classifyLink, fragmentGroups, fragmentIndex, isFragmentClass, pageStep, slideFile } from '@dc/core';
import { display, parsed, slideIds, toast, useStore, type Selection } from '../../store';
import { isHidden } from './slides';
import type { PresentCmd } from './presenterBus';

/** What the person had on the edit stage before presenting, put back when the presentation ends. */
let resume: { selection: Selection } | null = null;

/** The presenter console window while a two-screen presentation runs (this window is the audience). */
let consoleWin: Window | null = null;
/** The channel the audience window and the presenter console share. */
let bus: BroadcastChannel | null = null;

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const visibleIds = () => slideIds(useStore.getState()).filter((id) => !isHidden(id));

/** Start presenting on this one screen, with the speaker aids on it (N/S, the bar). */
export function startPresent(from: number | null, notes = false): void {
  begin(from, notes, false);
}

/**
 * Present on two windows: this one becomes the clean audience screen, a second window is the
 * presenter console (notes, next slide, timer). Falls back to the single screen when the browser
 * refuses to open the window (an embedded frame without popups, a popup blocker), with a hint.
 */
export function startPresenter(from: number | null, notes = false): void {
  if (!visibleIds().length) return toast(t('slides.present.nothing'));
  let win: Window | null = null;
  try {
    const url = new URL(location.href);
    url.searchParams.set('presenter', '1');
    win = window.open(url.toString(), 'dc-presenter', 'popup=yes,width=1120,height=820');
  } catch {
    win = null;
  }
  if (!win) {
    toast(t('slides.present.secondWindowBlocked'));
    return startPresent(from, notes);
  }
  consoleWin = win;
  begin(from, notes, true);
  void placeConsole(win);
}

function begin(from: number | null, notes: boolean, dual: boolean): void {
  const s = useStore.getState();
  const ids = visibleIds();
  if (!ids.length) return toast(t('slides.present.nothing'));
  const i = from ?? Math.max(0, ids.indexOf(s.slide ?? ''));
  resume = { selection: s.selection };
  useStore.setState({
    present: { index: Math.min(Math.max(0, i), ids.length - 1), step: 0, total: 0, leaving: null, notes, blank: false, help: false, typed: '', history: [], dual },
    mode: 'play',
    selection: null,
    menu: null,
  });
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
}

/** A screen the browser reports through the Window Management API (only the parts we use). */
interface ScreenLike {
  availLeft?: number;
  availTop?: number;
  availWidth?: number;
  availHeight?: number;
}
interface ScreenDetailsLike {
  currentScreen: ScreenLike;
  screens: ScreenLike[];
}

/**
 * Put the presenter console on a second display when the Window Management API says there is one.
 * Everything here is best-effort and silent: the console shows its own hint when it could not be
 * placed, so nothing of this appears on the audience screen.
 */
async function placeConsole(win: Window): Promise<void> {
  const anyWin = window as unknown as { getScreenDetails?: () => Promise<ScreenDetailsLike> };
  const extended = (window.screen as unknown as { isExtended?: boolean }).isExtended;
  try {
    if (typeof anyWin.getScreenDetails !== 'function' || extended === false) return;
    const details = await anyWin.getScreenDetails();
    const other = details.screens.find((s) => s !== details.currentScreen);
    if (!other) return;
    try {
      win.moveTo(other.availLeft ?? 0, other.availTop ?? 0);
      win.resizeTo(Math.min(other.availWidth ?? 1120, 1280), Math.min(other.availHeight ?? 820, 960));
    } catch {
      // browsers may refuse moveTo on a popup: it still opens and syncs where it is
    }
  } catch {
    // permission refused or the API threw: the console still opens and says how to move it
  }
}

export function stopPresent(): void {
  const s = useStore.getState();
  const back = resume;
  resume = null;
  const win = consoleWin;
  consoleWin = null;
  if (bus) {
    try {
      bus.postMessage({ dc: 'present', type: 'exit' });
    } catch {
      /* the channel may already be gone */
    }
  }
  try {
    win?.close();
  } catch {
    /* a window the browser no longer owns */
  }
  useStore.setState({ present: null, mode: 'edit', selection: back ? back.selection : s.selection });
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

/** Tell the presenter console which slide the audience shows. */
/** Tell the presenter console which slide the audience shows (the component calls this after the window links up). */
export function pushState(): void {
  const p = useStore.getState().present;
  if (!bus || !p) return;
  try {
    bus.postMessage({ dc: 'present', type: 'state', index: p.index, step: p.step, total: p.total, blank: p.blank });
  } catch {
    /* the console window closed between renders */
  }
}

/** A console button or key, applied here: this window is the source of truth. */
export function runCmd(cmd: PresentCmd, n?: number): void {
  switch (cmd) {
    case 'next':
      return presentStep(1);
    case 'prev':
      return presentStep(-1);
    case 'first':
      return presentFirst();
    case 'last':
      return presentLast();
    case 'blank':
      return toggleBlank();
    case 'exit':
      return stopPresent();
    case 'goto':
      if (n) goTo(n - 1);
      return;
  }
}

/** Next build, else next slide. Returns false at the end. */
export function presentStep(dir: 1 | -1): void {
  const s = useStore.getState();
  const p = s.present;
  if (!p) return;
  // a black screen is a pause: the first input brings the slide back without moving on
  if (p.blank) return useStore.setState({ present: { ...p, blank: false } });
  const ids = visibleIds();
  if (!ids.length) return stopPresent();
  // the same rule as the exported player (core's pageStep): a step first, a page back arrives finished
  const to = pageStep({ index: p.index, step: p.step }, dir, ids.length, (j) => buildCount(ids[j]));
  if (to === 'end') return stopPresent();
  if (!to) return;
  if (to.index === p.index) return useStore.setState({ present: { ...p, step: to.step, typed: '' } });
  useStore.setState({ present: { ...p, index: to.index, step: to.step, total: 0, typed: '', history: dir > 0 ? [] : p.history, leaving: reducedMotion() ? null : { index: p.index, dir } } });
}

/**
 * A hotspot was clicked (or opened with Enter) while presenting: resolve the raw target against this
 * deck's slides, jump there and remember where it came from; an http(s)/mailto URL opens in a new tab
 * and the deck stays put; anything else says why it could not go.
 */
export function presentGoto(target: string): void {
  const s = useStore.getState();
  const p = s.present;
  if (!p) return;
  const link = classifyLink(target, visibleIds(), 'slides');
  if (!link) return;
  if (link.kind === 'url') {
    window.open(link.url, '_blank', 'noopener');
    return;
  }
  if (link.kind === 'invalid') return toast(t(link.reason === 'scheme' ? 'prototype.invalidScheme' : 'prototype.invalidMissing'));
  const ids = visibleIds();
  const to = ids.indexOf(link.page);
  if (to < 0 || to === p.index) return;
  const history = [...p.history, p.index].slice(-50);
  useStore.setState({
    present: { ...p, index: to, step: 0, total: 0, typed: '', blank: false, history, leaving: reducedMotion() ? null : { index: p.index, dir: to > p.index ? 1 : -1 } },
  });
}

/** Back to the slide a link jumped from; with no jump behind, the previous slide. */
export function presentBack(): void {
  const p = useStore.getState().present;
  if (!p) return;
  const ids = visibleIds();
  let history = p.history;
  while (history.length) {
    const prev = history[history.length - 1];
    history = history.slice(0, -1);
    if (prev >= 0 && prev < ids.length && prev !== p.index) {
      useStore.setState({ present: { ...p, index: prev, step: 0, total: 0, typed: '', blank: false, history, leaving: reducedMotion() ? null : { index: p.index, dir: -1 } } });
      return;
    }
  }
  presentStep(-1);
}

/** Go straight to a slide (Home, End, a typed page number); a black screen goes away with it. */
function goTo(index: number): void {
  const s = useStore.getState();
  const p = s.present;
  if (!p) return;
  const ids = visibleIds();
  if (!ids.length) return;
  const to = Math.min(Math.max(0, index), ids.length - 1);
  if (to === p.index) return useStore.setState({ present: { ...p, typed: '', blank: false } });
  useStore.setState({
    present: { ...p, index: to, step: 0, total: 0, typed: '', blank: false, leaving: reducedMotion() ? null : { index: p.index, dir: to > p.index ? 1 : -1 } },
  });
}

export function presentFirst(): void {
  goTo(0);
}

export function presentLast(): void {
  goTo(visibleIds().length - 1);
}

/** A digit of a page number; the number is shown and jumps on Enter. */
export function presentDigit(digit: string): void {
  const p = useStore.getState().present;
  if (!p) return;
  useStore.setState({ present: { ...p, typed: (p.typed + digit).replace(/^0+(?=\d)/, '').slice(0, 4) } });
}

export function presentClearTyped(): void {
  const p = useStore.getState().present;
  if (p?.typed) useStore.setState({ present: { ...p, typed: '' } });
}

/** Enter: the typed page number, or the next step when none was typed. */
export function presentJump(): void {
  const p = useStore.getState().present;
  if (!p) return;
  if (!p.typed) return presentStep(1);
  const n = Number.parseInt(p.typed, 10);
  if (!n) return useStore.setState({ present: { ...p, typed: '' } });
  goTo(n - 1);
}

/** Backspace: erase a typed digit, else return to where a link came from, else step back. */
export function presentErase(): void {
  const p = useStore.getState().present;
  if (!p) return;
  if (p.typed) return useStore.setState({ present: { ...p, typed: p.typed.slice(0, -1) } });
  presentBack();
}

export function toggleBlank(): void {
  const p = useStore.getState().present;
  if (p) useStore.setState({ present: { ...p, blank: !p.blank, typed: '' } });
}

export function unblank(): void {
  const p = useStore.getState().present;
  if (p?.blank) useStore.setState({ present: { ...p, blank: false } });
}

export function toggleNotes(): void {
  const p = useStore.getState().present;
  if (p) useStore.setState({ present: { ...p, notes: !p.notes } });
}

export function toggleHelp(): void {
  const p = useStore.getState().present;
  if (p) useStore.setState({ present: { ...p, help: !p.help, typed: '' } });
}

/** Click steps a slide's builds take: every build that is not `auto` (known from the source, before its frame loads). */
function buildCount(id: string | undefined): number {
  const src = id ? display(useStore.getState(), slideFile(id)) : undefined;
  if (!src) return 0;
  const els = parsed(src).elements;
  const builds = els.filter((e) => {
    const b = e.attrs.find((a) => a.name === 'data-build-in')?.value;
    return b !== undefined && !/\bauto\b/.test(b);
  }).length;
  // an HTML deck's click steps: fragments, one step per data-fragment-index (as the runtime groups them)
  const fragments = els.filter((e) => e.parent && isFragmentClass(attr(e, 'class')));
  return builds + fragmentGroups(fragments.map((e) => ({ el: e, index: fragmentIndex(attr(e, 'data-fragment-index')) }))).length;
}

export function transitionOf(id: string | undefined): string {
  if (!id) return 'none';
  const src = display(useStore.getState(), slideFile(id));
  const root = src ? parsed(src).elements[0] : undefined;
  return root?.attrs.find((a) => a.name === 'data-transition')?.value ?? 'none';
}

/** How long the controls and the page count stay after the last movement. */
export const HINT_MS = 2600;

/** The presenter console window and its channel are shared with the component that links them up. */
export const getConsoleWin = (): Window | null => consoleWin;
export const setConsoleWin = (win: Window | null): void => { consoleWin = win; };
export const getBus = (): BroadcastChannel | null => bus;
export const setBus = (ch: BroadcastChannel | null): void => { bus = ch; };

