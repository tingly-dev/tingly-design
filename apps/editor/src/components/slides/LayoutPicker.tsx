import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  applyLayoutToSlide,
  deckSize,
  newSlideSource,
  slideFile,
  slideFromLayout,
  slideLayout,
} from '@dc/core';
import { deckOf, display, useStore } from '../../store';
import { Dialog } from '../Dialog';
import { SlideFrame } from './SlideFrame';
import { addSlideFromLayout, applyLayoutToSlideId, layoutEntries, layoutSourceOf, layoutUsage, saveSlideAsLayout } from './layouts';

const BLANK = '__blank__';

type SlotKey =
  | 'title' | 'subtitle' | 'kicker' | 'body' | 'body2' | 'body3' | 'image' | 'image2' | 'image3'
  | 'quote' | 'attribution' | 'footer' | 'page' | 'stat' | 'stat2' | 'stat3' | 'lede' | 'caption';

const SLOT_KEYS = new Set<SlotKey>(['title', 'subtitle', 'kicker', 'body', 'body2', 'body3', 'image', 'image2', 'image3', 'quote', 'attribution', 'footer', 'page', 'stat', 'stat2', 'stat3', 'lede', 'caption']);

/** Pick a layout for a new page, or one to apply to a page; applying shows the page it would make. */
export function LayoutPicker({ mode, slideId, after, close }: { mode: 'new' | 'apply'; slideId?: string; after?: string | null; close: () => void }) {
  // the whole state, not a freshly made usage object: zustand must not see a new snapshot on every render
  const state = useStore();
  const deck = deckOf(state);
  const usage = layoutUsage(state);
  const source = slideId ? display(state, slideFile(slideId)) : undefined;
  const { t } = useTranslation();
  const entries = layoutEntries(deck);
  const currentLayout = source ? slideLayout(source) : null;
  const [picked, setPicked] = useState<string | null>(() => {
    if (mode === 'new') return deck.defaultLayout ?? BLANK;
    return currentLayout ?? entries.find((e) => !e.starter)?.id ?? entries[0]?.id ?? null;
  });
  const layoutSource = picked && picked !== BLANK ? layoutSourceOf(state, picked) : undefined;

  const preview = useMemo(() => {
    const [W] = deckSize(deck);
    if (picked === BLANK) {
      return newSlideSource('preview', { size: deckSize(deck), title: t('starter.slideTitle'), body: t('starter.slideHint') });
    }
    if (!picked || !layoutSource) return undefined;
    const fill = { title: t('starter.slideTitle'), subtitle: '', body: t('starter.slideHint'), quote: t('starter.slideTitle') };
    if (mode === 'apply' && source && slideId) {
      const n = Math.max(1, deck.order.indexOf(slideId) + 1);
      return applyLayoutToSlide(layoutSource, picked, source, slideId, n).source;
    }
    return slideFromLayout(layoutSource, picked, 'preview', fill, 1);
  }, [picked, layoutSource, mode, source, slideId, deck, t]);

  const plan = useMemo(() => {
    if (mode !== 'apply' || !picked || picked === BLANK || !layoutSource || !source || !slideId) return undefined;
    return applyLayoutToSlide(layoutSource, picked, source, slideId, Math.max(1, deck.order.indexOf(slideId) + 1)).plan;
  }, [mode, picked, layoutSource, source, slideId, deck]);

  const go = () => {
    if (mode === 'new') addSlideFromLayout(after ?? null, picked === BLANK ? null : picked);
    else if (slideId && picked && picked !== BLANK) applyLayoutToSlideId(slideId, picked);
    close();
  };
  const canGo = mode === 'new' ? picked === BLANK || !!layoutSource : !!layoutSource && picked !== BLANK;
  const slotLabel = (name: string): string => (SLOT_KEYS.has(name as SlotKey) ? t(`slides.layout.slot.${name as SlotKey}`) : name);
  const [W, H] = deckSize(deck);
  const scale = 420 / W;

  return (
    <Dialog
      label={mode === 'new' ? t('slides.layout.pickNew') : t('slides.layout.pickApply')}
      className="layoutpick"
      onClose={close}
      onSubmit={canGo ? go : undefined}
    >
      <div className="lp-body">
        <div className="lp-list" role="listbox" aria-label={t('slides.layout.list')}>
          {mode === 'new' && (
            <button
              type="button"
              role="option"
              aria-selected={picked === BLANK}
              className={`lp-item${picked === BLANK ? ' on' : ''}`}
              onClick={() => setPicked(BLANK)}
              onDoubleClick={go}
            >
              <span className="lp-thumb blank" aria-hidden="true" />
              <span className="lp-name">{t('slides.layout.blank')}</span>
              <span className="lp-meta">{t('slides.layout.blankHint')}</span>
            </button>
          )}
          {entries.map((e) => (
            <button
              key={e.id}
              type="button"
              role="option"
              aria-selected={picked === e.id}
              className={`lp-item${picked === e.id ? ' on' : ''}`}
              onClick={() => setPicked(e.id)}
              onDoubleClick={() => {
                setPicked(e.id);
                if (mode === 'new') addSlideFromLayout(after ?? null, e.id);
                else if (slideId) applyLayoutToSlideId(slideId, e.id);
                close();
              }}
            >
              <span className="lp-name">
                {e.name}
                {deck.defaultLayout === e.id && <span className="lp-badge">{t('slides.layout.default')}</span>}
              </span>
              <span className="lp-meta">
                {usage[e.id] ? t('slides.layout.usedBy', { count: usage[e.id] }) : e.starter ? t('slides.layout.starterName') : t('slides.layout.unused')}
              </span>
            </button>
          ))}
        </div>
        <div className="lp-preview">
          {preview ? (
            <SlideFrame id="layout-preview" source={preview} scale={scale} use="thumb" />
          ) : (
            <div className="lp-preview-empty">{picked ? t('slides.layout.missing') : t('slides.layout.choose')}</div>
          )}
          {plan && (
            <div className="lp-plan">
              <p className="hint">{t('slides.layout.planHead')}</p>
              <ul>
                {plan.slots.map((slot) => (
                  <li key={slot.name}>
                    <b>{slotLabel(slot.name)}</b>
                    <span>{slot.preview || t('slides.layout.slotEmpty')}</span>
                  </li>
                ))}
              </ul>
              {plan.kept > 0 && <p className="hint">{t('slides.layout.keptHint', { count: plan.kept })}</p>}
            </div>
          )}
        </div>
      </div>
      <footer>
        <button type="button" className="btn outline" onClick={close}>
          {t('common.cancel')}
        </button>
        <button type="button" className="btn primary" disabled={!canGo} onClick={go}>
          {mode === 'new' ? t('slides.layout.create') : t('slides.layout.apply')}
        </button>
      </footer>
    </Dialog>
  );
}

/** Name the layout a page is saved as. */
export function SaveLayoutDialog({ slideId, defaultName, close }: { slideId: string; defaultName: string; close: () => void }) {
  const [name, setName] = useState(defaultName);
  const { t } = useTranslation();
  return (
    <Dialog
      label={t('slides.layout.saveTitle')}
      className="savelayout"
      onClose={close}
      onSubmit={() => {
        saveSlideAsLayout(slideId, name);
        close();
      }}
    >
      <p className="hint">{t('slides.layout.saveHint')}</p>
      <input
        className="input"
        value={name}
        autoFocus
        maxLength={200}
        onChange={(e) => setName(e.target.value)}
        aria-label={t('slides.layout.nameLabel')}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <footer>
        <button type="button" className="btn outline" onClick={close}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="btn primary" disabled={!name.trim()}>
          {t('slides.layout.save')}
        </button>
      </footer>
    </Dialog>
  );
}
