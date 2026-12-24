/**
 * A scene's named beats (`data-beats`) on the timeline (`.design/motion-stack.md` §11.5): a
 * labelled marker each, at its time in the scene's clip. Dragging one (or the arrow keys)
 * rewrites `data-beats` in one step, so everything timed from that beat moves with it.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseBeats, parseDc, parseScroll, rootElement, attr } from '@dc/core';
import { moveBeat } from './motion';
import { listenDrag } from './drag';

export function BeatMarkers(p: {
  scene: string;
  source: string | undefined;
  /** The scene's start on the piece, authored ms. */
  start: number;
  /** Authored ms → the CSS left of the axis. */
  at: (ms: number) => string;
  /** A client x → authored ms on the axis. */
  msAt: (x: number, axis: HTMLElement) => number;
  rate: number;
  onSeek: (ms: number) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<{ name: string; at: number } | null>(null);
  const root = p.source ? rootElement(parseDc(p.source)) : null;
  const parsed = parseBeats(root ? attr(root, 'data-beats') : undefined);
  if ('error' in parsed || !parsed.length) return null;
  const scroll = root ? parseScroll(attr(root, 'data-scroll')) : null;
  const pps = scroll && !('error' in scroll) ? scroll.pps : null;
  const drag = (e: React.PointerEvent, name: string, at0: number) => {
    e.preventDefault();
    e.stopPropagation();
    const axis = (e.currentTarget as HTMLElement).closest('.maxis') as HTMLElement;
    const x0 = e.clientX;
    let at = at0;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - x0) > 2) moved = true;
      at = Math.max(0, Math.round((p.msAt(ev.clientX, axis) - p.start) / 10) * 10);
      setDraft({ name, at });
    };
    const end = (commit: boolean) => {
      setDraft(null);
      if (!moved) p.onSeek(p.start + at0);
      else if (commit && at !== at0) moveBeat(p.scene, name, at);
    };
    listenDrag(move, end);
  };
  return (
    <>
      {parsed.map((b) => {
        const at = draft?.name === b.name ? draft.at : b.at;
        const secs = (at / p.rate / 1000).toFixed(1);
        const where = pps ? ` · ${Math.round((at / 1000) * pps).toLocaleString('en-US')} px` : '';
        return (
          <span
            key={b.name}
            className={`mbeat${draft?.name === b.name ? ' drag' : ''}`}
            style={{ left: p.at(p.start + at) }}
            role="slider"
            tabIndex={0}
            aria-label={t('motion.stage.beat', { name: b.name, time: secs }) + where}
            aria-valuenow={at}
            title={t('motion.stage.beatHint', { name: b.name, time: secs }) + where}
            onPointerDown={(e) => drag(e, b.name, b.at)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              e.stopPropagation();
              moveBeat(p.scene, b.name, b.at + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1000 : 100));
            }}
          >
            <span className="mbeatname">{b.name}</span>
          </span>
        );
      })}
    </>
  );
}
