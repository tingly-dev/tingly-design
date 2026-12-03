import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { slideFile } from '@dc/core';
import { deckOf, display, slideIds, useStore } from '../../store';
import { isHidden, notesOf } from './slides';
import { SlideFrame } from './SlideFrame';
import { useFit } from './Stage';
import { isPresentMsg, presentChannel, type PresentCmd } from './presenterBus';

/** What the audience window tells this one. */
interface Sync {
  index: number;
  step: number;
  total: number;
  blank: boolean;
}

/** mm:ss for the clock that runs while a deck is presented. */
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** A slide drawn small and fitted to its box, used for the current and the next slide. */
function Thumb({ id, label }: { id: string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const k = useFit(box, 0, 0);
  return (
    <div className="pc-thumbbox" ref={box}>
      <div className="pc-thumblabel">{label}</div>
      {k > 0 && <SlideFrame id={id} scale={k} use="thumb" />}
    </div>
  );
}

/** The clock: counts while presenting, can be paused / resumed and reset. */
function Timer() {
  const { t } = useTranslation();
  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(true);
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (!running) {
      last.current = null;
      return;
    }
    last.current = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const delta = now - (last.current ?? now);
      last.current = now;
      setElapsed((e) => e + delta);
    }, 250);
    return () => window.clearInterval(id);
  }, [running]);
  const reset = () => {
    setElapsed(0);
    last.current = running ? performance.now() : null;
  };
  return (
    <div className="pc-timer" role="group" aria-label={t('slides.present.timer')}>
      <span className="pc-clock" aria-live="off">
        {clock(elapsed)}
      </span>
      <button className="tb" onClick={() => setRunning((r) => !r)} aria-pressed={!running}>
        {running ? t('slides.present.timerPause') : t('slides.present.timerResume')}
      </button>
      <button className="tb" onClick={reset}>
        {t('slides.present.timerReset')}
      </button>
    </div>
  );
}

/**
 * The speaker's window of a two-screen presentation (`.design/present.md`): the current slide, the
 * next one, this slide's speaker notes and a clock. The audience window is the source of truth; this
 * one mirrors it over a BroadcastChannel and sends back the buttons and keys the speaker presses here.
 */
export function PresenterConsole() {
  const { t } = useTranslation();
  const project = useStore((s) => s.project);
  const ids = useStore((s) => slideIds(s)).filter((id) => !isHidden(id));
  const title = useStore((s) => deckOf(s).title);
  const bus = useRef<BroadcastChannel | null>(null);
  const [sync, setSync] = useState<Sync>({ index: 0, step: 0, total: 0, blank: false });
  // the audience window could not put this one on a second display: say so here, where the speaker
  // looks, never on the audience screen
  const [placeHint, setPlaceHint] = useState<string | null>(null);
  useEffect(() => {
    const extended = (window.screen as unknown as { isExtended?: boolean }).isExtended;
    if (extended === false) setPlaceHint(t('slides.present.oneDisplay'));
    else if (typeof (window as unknown as { getScreenDetails?: unknown }).getScreenDetails !== 'function') setPlaceHint(t('slides.present.movePresenter'));
  }, [t]);

  const current = ids[sync.index];
  const next = ids[sync.index + 1];
  const source = useStore((s) => (current ? display(s, slideFile(current)) : undefined));

  useEffect(() => {
    if (!project) return;
    const ch = new BroadcastChannel(presentChannel(project));
    bus.current = ch;
    ch.onmessage = (ev: MessageEvent) => {
      const m = ev.data;
      if (!isPresentMsg(m)) return;
      if (m.type === 'state') setSync({ index: m.index, step: m.step, total: m.total, blank: m.blank });
      else if (m.type === 'exit') {
        try {
          window.close();
        } catch {
          /* no longer ours to close */
        }
      }
    };
    ch.postMessage({ dc: 'present', type: 'hello' });
    // the audience window going away (its tab closed) ends this one too
    const timer = window.setInterval(() => {
      if (window.opener?.closed) {
        try {
          window.close();
        } catch {
          /* nothing to do */
        }
      }
    }, 1000);
    return () => {
      window.clearInterval(timer);
      ch.close();
      if (bus.current === ch) bus.current = null;
    };
  }, [project]);

  const send = (cmd: PresentCmd, n?: number) => bus.current?.postMessage({ dc: 'present', type: 'cmd', cmd, n });

  // the console becomes the speaker's keyboard: keys here drive the audience window
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key;
      const lower = k.toLowerCase();
      let handled = true;
      if (k === 'Escape') {
        send('exit');
        try {
          window.close();
        } catch {
          /* nothing to do */
        }
      } else if (/^(ArrowRight|ArrowDown|PageDown|Enter| )$/.test(k)) send('next');
      else if (/^(ArrowLeft|ArrowUp|PageUp|Backspace)$/.test(k)) send('prev');
      else if (k === 'Home') send('first');
      else if (k === 'End') send('last');
      else if (lower === 'b') send('blank');
      else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // a click on a control hides with the key handler above: keep the buttons simple
  const control = (fn: () => void) => () => fn();

  return (
    <div className="presenter" role="dialog" aria-label={t('slides.present.presenterLabel')}>
      <header className="pc-head">
        <div className="pc-title">{title || t('slides.present.presenterLabel')}</div>
        <div className="pc-count" aria-label={t('slides.present.pageCount')}>
          {ids.length ? sync.index + 1 : 0} / {ids.length}
        </div>
        <Timer />
      </header>
      <div className="pc-body">
        <section className="pc-current" aria-label={t('slides.present.current')}>
          {current ? <Thumb id={current} label={t('slides.present.current')} /> : <div className="pc-empty" />}
        </section>
        <aside className="pc-side">
          <section className="pc-next" aria-label={t('slides.present.nextSlide')}>
            {next ? <Thumb id={next} label={t('slides.present.nextSlide')} /> : <div className="pc-end">{t('slides.present.endOfDeck')}</div>}
          </section>
          <section className="pc-notes" aria-label={t('slides.present.notes')}>
            <div className="pc-noteshead">{t('slides.present.notes')}</div>
            <div className="pc-notesbody">{notesOf(source) || t('slides.present.noNotes')}</div>
          </section>
        </aside>
      </div>
      <footer className="pc-foot">
        <button className="tb" onClick={control(() => send('prev'))} aria-label={t('slides.present.previous')}>
          ‹ {t('slides.present.previous')}
        </button>
        <button className="tb" onClick={control(() => send('next'))} aria-label={t('slides.present.next')}>
          {t('slides.present.next')} ›
        </button>
        <button className="tb" onClick={control(() => send('blank'))} aria-pressed={sync.blank}>
          {t('slides.present.black')}
        </button>
        <span className="pc-spacer" />
        {placeHint && <span className="pc-hint">{placeHint}</span>}
        <button className="tb" onClick={control(() => send('exit'))}>
          {t('slides.present.exit')}
        </button>
      </footer>
    </div>
  );
}
