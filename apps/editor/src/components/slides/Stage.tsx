import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { deckSize, checkSlide, layoutFile, slideFile, isHtmlDeck } from '@dc/core';
import { deckOf, display, parsed, useStore } from '../../store';
import { notesOf, setNotes } from './slides';
import { closeLayout, updateSlidesUsingLayout, useOpenLayout } from './layouts';
import { NoteBox } from '../NoteBox';
import { SlideFrame } from './SlideFrame';
import { useElementSize } from '../../hooks';

export function useFit(ref: React.RefObject<HTMLElement | null>, padX: number, padY: number): number {
  const [, { w, h }] = useElementSize(ref);
  const W = useStore((s) => deckSize(deckOf(s))[0]);
  const H = useStore((s) => deckSize(deckOf(s))[1]);
  if (!w || !h) return 0.4;
  return Math.max(0.01, Math.min((w - padX * 2) / W, (h - padY * 2) / H));
}

function Notes({ id }: { id: string }) {
  const source = useStore((s) => display(s, slideFile(id)));
  const { t } = useTranslation();
  return (
    <NoteBox
      saved={notesOf(source)}
      current={() => notesOf(display(useStore.getState(), slideFile(id)))}
      onSave={(v) => setNotes(id, v)}
      placeholder={t('slides.stage.notesPlaceholder')}
      label={t('slides.stage.notesLabel')}
    />
  );
}

function Issues({ id, file }: { id: string; file: string }) {
  const source = useStore((s) => display(s, file));
  const html = useStore((s) => isHtmlDeck(deckOf(s)));
  const issues = useMemo(() => (source ? checkSlide(parsed(source), id, { html }).filter((i) => i.level !== 'note') : []), [source, id, html]);
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  if (!issues.length) return null;
  const errors = issues.filter((i) => i.level === 'error').length;
  return (
    <div className={`issues ${errors ? 'err' : ''}`}>
      <button className="ibtn" onClick={() => setOpen(!open)} aria-expanded={open}>
        {errors ? t('slides.stage.errors', { count: errors }) : t('slides.stage.hints', { count: issues.length })}
      </button>
      {open && (
        <ul>
          {issues.map((i, n) => (
            <li
              key={n}
              className={i.level}
              onClick={() => i.tid !== null && useStore.setState({ selection: { kind: 'el', file, tid: i.tid } })}
            >
              {i.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A layout is on the stage: its name, how many pages follow it, and the way back. */
function LayoutBar() {
  const info = useOpenLayout();
  const { t } = useTranslation();
  if (!info) return null;
  return (
    <div className="layoutbar" role="status">
      <span className="lt">{t('slides.layout.editing', { name: info.name })}</span>
      <span className="hint">{t('slides.layout.usedBy', { count: info.used })}</span>
      <span className="grow" />
      <button className="btn sm outline" disabled={!info.used} onClick={() => updateSlidesUsingLayout(info.id)}>
        {t('slides.layout.update', { count: info.used })}
      </button>
      <button className="btn sm primary" onClick={closeLayout}>
        {t('common.done')}
      </button>
    </div>
  );
}

export function Stage() {
  const slide = useStore((s) => s.slide);
  const layout = useStore((s) => s.layout);
  const area = useRef<HTMLDivElement>(null);
  const k = useFit(area, 40, 40);
  const file = layout ? layoutFile(layout) : slide ? slideFile(slide) : null;
  const id = layout ?? slide;
  const error = useStore((s) => (file ? s.runtimeErrors[file] : null));
  const { t } = useTranslation();
  return (
    <div className="sarea" ref={area} onPointerDown={(e) => e.target === e.currentTarget && useStore.setState({ selection: null })}>
      {file && id ? (
        <div className={`scol${layout ? ' editing-layout' : ''}`}>
          <LayoutBar />
          <div className="shead2">
            <Issues id={id} file={file} />
            {error && (
              <span className="badge err" title={error}>
                {t('slides.stage.error')}
              </span>
            )}
          </div>
          <SlideFrame id={id} file={file} scale={k} use="stage" />
          {!layout && slide && <Notes key={slide} id={slide} />}
        </div>
      ) : (
        <div className="empty">{t('slides.stage.empty')}</div>
      )}
    </div>
  );
}
