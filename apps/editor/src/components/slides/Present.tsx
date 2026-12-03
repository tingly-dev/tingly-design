import { useCallback, useEffect, useRef, useState } from 'react';
import type { TouchEvent as RTouchEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { t } from '../../i18n';
import { slideFile } from '@dc/core';
import { display, parsed, slideIds, toast, useStore, type Selection } from '../../store';
import { isHidden, notesOf } from './slides';
import { SlideFrame } from './SlideFrame';
import { useFit } from './Stage';

/** What the person had on the edit stage before presenting, put back when the presentation ends. */
let resume: { selection: Selection } | null = null;

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const visibleIds = () => slideIds(useStore.getState()).filter((id) => !isHidden(id));

export function startPresent(from: number | null, notes = false): void {
  const s = useStore.getState();
  const ids = visibleIds();
  if (!ids.length) return toast(t('slides.present.nothing'));
  const i = from ?? Math.max(0, ids.indexOf(s.slide ?? ''));
  resume = { selection: s.selection };
  useStore.setState({
    present: { index: Math.min(Math.max(0, i), ids.length - 1), step: 0, total: 0, leaving: null, notes, blank: false, help: false, typed: '' },
    mode: 'play',
    selection: null,
    menu: null,
  });
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
}

export function stopPresent(): void {
  const s = useStore.getState();
  const back = resume;
  resume = null;
  useStore.setState({ present: null, mode: 'edit', selection: back ? back.selection : s.selection });
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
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
  useStore.setState({ present: { ...p, index: next, step: 0, total: 0, typed: '', leaving: reducedMotion() ? null : { index: p.index, dir } } });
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

/** Backspace: erase a typed digit, or step back when none is being typed. */
export function presentErase(): void {
  const p = useStore.getState().present;
  if (!p) return;
  if (p.typed) return useStore.setState({ present: { ...p, typed: p.typed.slice(0, -1) } });
  presentStep(-1);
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

  const showBar = hint && !p.blank && !p.help;
  return (
    <div className={`present ${p.notes ? 'withnotes' : ''}`} role="dialog" aria-label={t('slides.present.label')} onPointerMove={kick}>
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
              onSteps={(total) => useStore.setState((s) => (s.present && s.present.total !== total ? { present: { ...s.present, total } } : {}))}
            />
          </div>
        )}
        {!p.blank && !p.help && (
          <>
            <button className="pzone pz-back" tabIndex={-1} aria-label={t('slides.present.previous')} onClick={() => zone(-1)} />
            <button className="pzone pz-next" tabIndex={-1} aria-label={t('slides.present.next')} onClick={() => zone(1)} />
          </>
        )}
        {p.blank && <button className="pblack" tabIndex={-1} aria-label={t('slides.present.resume')} onClick={unblank} />}
        {p.help && (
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
      {p.notes && (
        <aside className="pnotes" aria-label={t('slides.present.notes')}>
          <div className="pn-h">{t('slides.present.notesHead', { n: p.index + 1, total: ids.length })}</div>
          <div className="pn-b">{notesOf(source) || t('slides.present.noNotes')}</div>
        </aside>
      )}
      {p.typed && <div className="pgoto">{t('slides.present.goTo', { n: p.typed })}</div>}
      <div className={`pbar ${showBar ? 'show' : ''}`}>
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
