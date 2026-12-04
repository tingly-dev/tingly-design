import { useCallback, useEffect, useRef, useState } from 'react';
import type { TouchEvent as RTouchEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { t } from '../../i18n';
import { classifyLink, slideFile } from '@dc/core';
import { display, parsed, slideIds, toast, useStore, type Selection } from '../../store';
import { isHidden, notesOf } from './slides';
import { SlideFrame } from './SlideFrame';
import { useFit } from './Stage';
import { isPresentMsg, presentChannel, type PresentCmd } from './presenterBus';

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
function pushState(): void {
  const p = useStore.getState().present;
  if (!bus || !p) return;
  try {
    bus.postMessage({ dc: 'present', type: 'state', index: p.index, step: p.step, total: p.total, blank: p.blank });
  } catch {
    /* the console window closed between renders */
  }
}

/** A console button or key, applied here: this window is the source of truth. */
function runCmd(cmd: PresentCmd, n?: number): void {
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
  if (dir > 0 && p.step < buildCount(ids[p.index])) return useStore.setState({ present: { ...p, step: p.step + 1, typed: '' } });
  const next = p.index + dir;
  if (next < 0) return;
  if (next >= ids.length) return stopPresent();
  useStore.setState({ present: { ...p, index: next, step: 0, total: 0, typed: '', history: dir > 0 ? [] : p.history, leaving: reducedMotion() ? null : { index: p.index, dir } } });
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
  return parsed(src).elements.filter((e) => {
    const b = e.attrs.find((a) => a.name === 'data-build-in')?.value;
    return b !== undefined && !/\bauto\b/.test(b);
  }).length;
}

function transitionOf(id: string | undefined): string {
  if (!id) return 'none';
  const src = display(useStore.getState(), slideFile(id));
  const root = src ? parsed(src).elements[0] : undefined;
  return root?.attrs.find((a) => a.name === 'data-transition')?.value ?? 'none';
}

/** How long the controls and the page count stay after the last movement. */
const HINT_MS = 2600;

export function Present() {
  const p = useStore((s) => s.present)!;
  const ids = useStore((s) => slideIds(s)).filter((id) => !isHidden(id));
  const project = useStore((s) => s.project);
  const box = useRef<HTMLDivElement>(null);
  const k = useFit(box, 0, 0);
  const id = ids[p.index];
  const leaving = p.leaving ? ids[p.leaving.index] : undefined;
  // the slide being left decides how it leaves
  const tr = p.leaving ? transitionOf(p.leaving.dir > 0 ? leaving : id) : 'none';
  useEffect(() => {
    if (!p.leaving) return;
    const timer = setTimeout(() => useStore.setState((s) => (s.present ? { present: { ...s.present, leaving: null } } : {})), 650);
    return () => clearTimeout(timer);
  }, [p.leaving]);
  const source = useStore((s) => (id ? display(s, slideFile(id)) : undefined));
  const { t } = useTranslation();
  const dual = !!p.dual;

  // two windows: keep the presenter console in step, and let it drive this window (the audience)
  useEffect(() => {
    if (!dual || !project) return;
    const ch = new BroadcastChannel(presentChannel(project));
    bus = ch;
    ch.onmessage = (ev: MessageEvent) => {
      const m = ev.data;
      if (!isPresentMsg(m)) return;
      if (m.type === 'hello') pushState();
      else if (m.type === 'cmd') runCmd(m.cmd, m.n);
      else if (m.type === 'exit') stopPresent();
    };
    pushState();
    return () => {
      ch.close();
      if (bus === ch) bus = null;
    };
  }, [dual, project]);

  useEffect(() => {
    if (dual) pushState();
  }, [dual, p.index, p.step, p.total, p.blank]);

  // the presenter console can be closed by its own title bar: fall back to the single screen
  useEffect(() => {
    if (!dual) return;
    const timer = window.setInterval(() => {
      if (consoleWin && consoleWin.closed) {
        consoleWin = null;
        useStore.setState((s) => (s.present ? { present: { ...s.present, dual: false } } : {}));
        toast(t('slides.present.presenterClosed'));
      }
    }, 600);
    return () => window.clearInterval(timer);
  }, [dual, t]);

  // the controls and the page count appear on movement and fade after a few seconds
  const [hint, setHint] = useState(true);
  const hintTimer = useRef<number>(0);
  const kick = useCallback(() => {
    setHint(true);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(false), HINT_MS);
  }, []);
  useEffect(() => {
    kick();
    return () => window.clearTimeout(hintTimer.current);
  }, [kick]);

  // a swipe pages; the click it may trail behind is ignored once
  const touch = useRef<{ x: number; y: number; at: number } | null>(null);
  const swipedAt = useRef(0);
  const onTouchStart = (e: RTouchEvent) => {
    const p0 = e.touches[0];
    touch.current = { x: p0.clientX, y: p0.clientY, at: Date.now() };
    kick();
  };
  const onTouchEnd = (e: RTouchEvent) => {
    const start = touch.current;
    touch.current = null;
    if (!start) return;
    const end = e.changedTouches[0];
    const dx = end.clientX - start.x;
    const dy = end.clientY - start.y;
    if (Date.now() - start.at < 800 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      swipedAt.current = Date.now();
      presentStep(dx > 0 ? -1 : 1);
    }
  };

  const zone = (dir: 1 | -1) => {
    if (Date.now() - swipedAt.current < 400) return;
    kick();
    presentStep(dir);
  };

  const showBar = hint && !p.blank && !p.help && !dual;
  return (
    <div className={`present ${p.notes && !dual ? 'withnotes' : ''} ${dual ? 'audience' : ''}`} role="dialog" aria-label={t('slides.present.label')} onPointerMove={kick}>
      <div className="pstage" ref={box} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {leaving && p.leaving && (
          <div key={'out' + leaving} className={`pslide out t-${tr} d${p.leaving.dir > 0 ? 'f' : 'b'}`}>
            <SlideFrame id={leaving} scale={k} use="present" step={99} />
          </div>
        )}
        {id && (
          <div key={id} className={`pslide in ${p.leaving ? `t-${tr} d${p.leaving.dir > 0 ? 'f' : 'b'}` : ''}`}>
            <SlideFrame
              id={id}
              scale={k}
              use="present"
              step={p.step}
              onActivity={kick}
              onSteps={(total) => useStore.setState((s) => (s.present && s.present.total !== total ? { present: { ...s.present, total } } : {}))}
            />
          </div>
        )}
        {p.leaving && !p.blank && !p.help && !dual && (
          <>
            {/* while a slide is changing the new frame may not be ready yet: these zones page until it is */}
            <button className="pzone pz-back" tabIndex={-1} aria-label={t('slides.present.previous')} onClick={() => zone(-1)} />
            <button className="pzone pz-next" tabIndex={-1} aria-label={t('slides.present.next')} onClick={() => zone(1)} />
          </>
        )}
        {p.blank && <button className="pblack" tabIndex={-1} aria-label={t('slides.present.resume')} onClick={unblank} />}
        {p.help && !dual && (
          <div className="phelp" role="dialog" aria-label={t('slides.present.helpTitle')}>
            <h2>{t('slides.present.helpTitle')}</h2>
            <dl>
              <dt>→ ↓ PgDn Space ↵</dt>
              <dd>{t('common.shortcut.presentNext')}</dd>
              <dt>← ↑ PgUp ⌫</dt>
              <dd>{t('common.shortcut.presentBack')}</dd>
              <dt>Home End</dt>
              <dd>{t('common.shortcut.presentFirst')}</dd>
              <dt>1–9 ↵</dt>
              <dd>{t('common.shortcut.presentJump')}</dd>
              <dt>B</dt>
              <dd>{t('common.shortcut.presentBlack')}</dd>
              <dt>N S</dt>
              <dd>{t('common.shortcut.presentNotes')}</dd>
              <dt>F</dt>
              <dd>{t('common.shortcut.presentFull')}</dd>
              <dt>Esc</dt>
              <dd>{t('common.shortcut.presentExit')}</dd>
            </dl>
            <button className="tb" onClick={toggleHelp}>
              {t('common.close')}
            </button>
          </div>
        )}
      </div>
      {p.notes && !dual && (
        <aside className="pnotes" aria-label={t('slides.present.notes')}>
          <div className="pn-h">{t('slides.present.notesHead', { n: p.index + 1, total: ids.length })}</div>
          <div className="pn-b">{notesOf(source) || t('slides.present.noNotes')}</div>
        </aside>
      )}
      {p.typed && !dual && <div className="pgoto">{t('slides.present.goTo', { n: p.typed })}</div>}
      <div className={`pbar ${showBar ? 'show' : ''}`}>
        {p.history.length > 0 && !dual && (
          <button className="tb" tabIndex={-1} onClick={presentBack} title={t('prototype.back')} aria-label={t('prototype.back')}>
            ↩ {t('prototype.back')}
          </button>
        )}
        <button className="tb" tabIndex={-1} onClick={() => zone(-1)} aria-label={t('slides.present.previous')}>
          ‹
        </button>
        <span className="pcount">
          {p.index + 1} / {ids.length}
        </span>
        <button className="tb" tabIndex={-1} onClick={() => zone(1)} aria-label={t('slides.present.next')}>
          ›
        </button>
        <button className="tb" tabIndex={-1} onClick={() => useStore.setState({ present: { ...p, notes: !p.notes } })} aria-pressed={p.notes}>
          {t('slides.present.toggleNotes')}
        </button>
        <button className="tb" tabIndex={-1} onClick={toggleHelp} aria-label={t('slides.present.help')}>
          ?
        </button>
        <button className="tb" tabIndex={-1} onClick={stopPresent}>
          {t('slides.present.exit')}
        </button>
      </div>
    </div>
  );
}
