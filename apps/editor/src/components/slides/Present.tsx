import { useCallback, useEffect, useRef, useState } from 'react';
import type { TouchEvent as RTouchEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { slideFile } from '@dc/core';
import { display, slideIds, toast, useStore } from '../../store';
import { isHidden, notesOf } from './slides';
import { SlideFrame } from './SlideFrame';
import { useFit } from './Stage';
import { isPresentMsg, presentChannel } from './presenterBus';
import { HINT_MS, getBus, getConsoleWin, presentBack, presentStep, pushState, runCmd, setBus, setConsoleWin, stopPresent, toggleHelp, transitionOf, unblank } from './presentState';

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
    setBus(ch);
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
      if (getBus() === ch) setBus(null);
    };
  }, [dual, project]);

  useEffect(() => {
    if (dual) pushState();
  }, [dual, p.index, p.step, p.total, p.blank]);

  // the presenter console can be closed by its own title bar: fall back to the single screen
  useEffect(() => {
    if (!dual) return;
    const timer = window.setInterval(() => {
      const win = getConsoleWin();
      if (win && win.closed) {
        setConsoleWin(null);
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
