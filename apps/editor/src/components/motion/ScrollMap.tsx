/**
 * The map of a scrolled page (`.design/scroll-long-page.md` §5.2): the whole layout as a thin rail beside
 * the stage, its chapters (`data-beats`) as bands, and the window the stage shows as a frame that follows the
 * playhead; pressing or dragging on the rail seeks, so the long page is walked without a timeline. Reads
 * the same scroll spec the player and the exports read.
 */
import { useTranslation } from 'react-i18next';
import { scrollAt, scrollSpan, timeAtScroll, type Beat, type ScrollSpec } from '@dc/core';
import { listenDrag } from './drag';

export function ScrollMap(p: {
  spec: ScrollSpec;
  beats: Beat[];
  /** Authored ms into the scene. */
  at: number;
  /** Seek to authored ms into the scene. */
  onSeek: (ms: number) => void;
}) {
  const { t } = useTranslation();
  const { spec } = p;
  const y = scrollAt(spec, p.at);
  const pct = (px: number) => `${(px / spec.world) * 100}%`;
  const screens = spec.world / spec.view;
  const at = (e: { clientY: number }, rail: HTMLElement) => {
    const r = rail.getBoundingClientRect();
    const px = ((e.clientY - r.top) / r.height) * spec.world - spec.view / 2;
    return timeAtScroll(spec, Math.max(0, Math.min(scrollSpan(spec), px)));
  };
  const bands = p.beats.map((b, i) => ({ name: b.name, from: (b.at / 1000) * spec.pps, to: i + 1 < p.beats.length ? (p.beats[i + 1].at / 1000) * spec.pps : spec.world }));
  return (
    <div className="mscrollmap" role="group" aria-label={t('motion.scrollMap.label')}>
      <div
        className="mscrollrail"
        role="slider"
        tabIndex={0}
        aria-label={t('motion.scrollMap.rail')}
        aria-valuemin={0}
        aria-valuemax={Math.round(scrollSpan(spec))}
        aria-valuenow={Math.round(y)}
        onPointerDown={(e) => {
          e.preventDefault();
          const rail = e.currentTarget;
          p.onSeek(at(e, rail));
          listenDrag((ev) => p.onSeek(at(ev, rail)), () => {});
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const step = (e.shiftKey ? spec.view : spec.view / 10) * (e.key === 'ArrowDown' ? 1 : -1);
          p.onSeek(timeAtScroll(spec, Math.max(0, Math.min(scrollSpan(spec), y + step))));
        }}
      >
        {bands.map((b, i) => (
          <i key={b.name} className={`mscrollband${i % 2 ? ' alt' : ''}`} style={{ top: pct(b.from), height: pct(b.to - b.from) }} title={b.name}>
            <span>{b.name}</span>
          </i>
        ))}
        <b className="mscrollwin" style={{ top: pct(y), height: pct(spec.view) }} />
      </div>
      <span className="mscrollread" title={t('motion.scrollMap.readHint')}>
        {t('motion.scrollMap.read', { px: Math.round(y).toLocaleString('en-US'), screen: (y / spec.view + 1).toFixed(1), screens: screens.toFixed(1) })}
      </span>
    </div>
  );
}
