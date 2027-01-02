/**
 * The Sound lane under the scenes: one row of blocks, each a clip in
 * motion.json's `audio`. A block drags to move, its edges trim, a click opens
 * the inspector; there is no waveform, no split and no extra track on purpose
 * (`.design/motion-audio.md`).
 */
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AUDIO_ACCEPT, isScorePath, type MotionAudio, type MotionJson } from '@dc/core';
import { useStore } from '../../store';
import { scoreBankMissing, scoreEnabled } from '../../experimental';
import { canImportMaterial } from '../../sdk/actions';
import { listenDrag } from './drag';
import { addAudioFile, removeAudio, setAudio } from './motion';

type Mode = 'move' | 'left' | 'right';
interface Draft {
  index: number;
  start: number;
  offset: number;
  duration: number;
}

/** The file's name without its folder, extension and content hash. */
function nameOf(src: string): string {
  return (src.split('/').pop() ?? src).replace(/\.score\.json$/, '').replace(/\.[^.]+$/, '').replace(/[-_][a-f0-9]{8}$/i, '').replace(/[-_]+/g, ' ');
}

export function SoundLane(p: {
  motion: MotionJson;
  /** authored milliseconds of the whole timeline (as the scene clips use) */
  axisMs: number;
  rate: number;
  /** played milliseconds at the playhead */
  time: number;
  selected: number | null;
  durations: Map<string, number>;
  missing: Set<string>;
  pause: () => void;
  /** the scenes' authored starts and lengths, for snapping */
  windows: { start: number; duration: number }[];
}) {
  const { t } = useTranslation();
  const fileRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const axisSec = Math.max(0.1, p.axisMs / p.rate / 1000);
  const clips = p.motion.audio;
  // a backend that cannot keep `audio/` (an older or narrower host) offers no add button, and no empty lane
  const canAdd = canImportMaterial('motion', 'audio');
  const lengthOf = (c: MotionAudio, index: number) => {
    if (draft?.index === index) return draft.duration;
    const own = Number(c.duration);
    if (Number.isFinite(own) && own > 0) return own;
    const decoded = p.durations.get(c.src);
    return decoded && decoded > 0 ? decoded : 2;
  };

  const select = (index: number | null) => {
    const view = useStore.getState().motionView;
    if (view) useStore.setState({ selection: null, selected: [], motionView: { ...view, audio: index } });
  };

  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    p.pause();
    const at = Math.max(0, p.time / 1000);
    for (const file of Array.from(files)) await addAudioFile(file, at);
    if (fileRef.current) fileRef.current.value = '';
  };

  const targets = (skip: number) => {
    const out = [0, p.time / 1000];
    for (const w of p.windows) out.push(w.start / p.rate / 1000, (w.start + w.duration) / p.rate / 1000);
    clips.forEach((c, i) => {
      if (i === skip) return;
      const s = Math.max(0, c.start ?? 0);
      out.push(s, s + lengthOf(c, i));
    });
    return out;
  };

  const startDrag = (e: React.PointerEvent, index: number, mode: Mode) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    p.pause();
    select(index);
    const lane = (e.currentTarget as HTMLElement).closest('.msoundaxis') as HTMLElement | null;
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    const perPx = axisSec / Math.max(1, rect.width);
    const x0 = e.clientX;
    const clip = clips[index];
    const baseStart = Math.max(0, Number(clip.start) || 0);
    const baseOffset = Math.max(0, Number(clip.offset) || 0);
    const baseLen = lengthOf(clip, index);
    const points = targets(index);
    const snap = (sec: number) => {
      let best = sec;
      let dist = 6 * perPx;
      for (const t of points) {
        const d = Math.abs(sec - t);
        if (d < dist) {
          dist = d;
          best = t;
        }
      }
      return Math.max(0, Math.round(best * 10) / 10);
    };
    let patch: Partial<MotionAudio> = {};
    const move = (ev: PointerEvent) => {
      const d = (ev.clientX - x0) * perPx;
      if (mode === 'move') {
        const start = snap(baseStart + d);
        patch = { start };
        setDraft({ index, start, offset: baseOffset, duration: baseLen });
      } else if (mode === 'left') {
        const start = snap(Math.max(0, baseStart + d));
        const head = start - baseStart;
        const offset = Math.max(0, baseOffset + head);
        const duration = Math.max(0.1, baseLen - head);
        patch = { start, offset, duration };
        setDraft({ index, start, offset, duration });
      } else {
        const duration = Math.max(0.1, Math.round((baseLen + d) * 10) / 10);
        patch = { duration };
        setDraft({ index, start: baseStart, offset: baseOffset, duration });
      }
    };
    const end = (commit: boolean) => {
      setDraft(null);
      if (commit && Object.keys(patch).length) setAudio(index, patch);
    };
    listenDrag(move, end);
  };

  if (!canAdd && clips.length === 0) return null;
  return (
    <div className="msound">
      <div className="msoundhead">
        <span>{t('motion.sound.lane')}</span>
        {canAdd && clips.length > 0 && (
          <button className="msoundplus" onClick={() => fileRef.current?.click()} title={t('motion.sound.addHint')} aria-label={t('motion.sound.add')}>
            +
          </button>
        )}
        {canAdd && <input ref={fileRef} type="file" accept={AUDIO_ACCEPT} multiple hidden onChange={(e) => void add(e.currentTarget.files)} aria-label={t('motion.sound.add')} />}
      </div>
      <div className="msoundaxis" aria-label={t('motion.sound.lane')}>
        {clips.length === 0 ? (
          <button className="msoundadd" onClick={() => fileRef.current?.click()} title={t('motion.sound.addHint')}>
            + {t('motion.sound.add')}
          </button>
        ) : (
          clips.map((c, i) => {
            const start = draft?.index === i ? draft.start : Math.max(0, Number(c.start) || 0);
            const len = lengthOf(c, i);
            const missing = p.missing.has(c.src);
            return (
              <div
                key={`${c.src}:${i}`}
                role="button"
                tabIndex={0}
                className={`msoundclip${p.selected === i ? ' on' : ''}${missing ? ' missing' : ''}`}
                style={{ left: `${(start / axisSec) * 100}%`, width: `${(len / axisSec) * 100}%` }}
                aria-label={t('motion.sound.clip', { name: nameOf(c.src), start: start.toFixed(1), length: len.toFixed(1) })}
                aria-pressed={p.selected === i}
                title={missing ? (isScorePath(c.src) && scoreBankMissing() ? t('motion.score.needsBank') : t('motion.sound.missing', { src: c.src })) : t('motion.sound.clipHint', { name: nameOf(c.src), length: len.toFixed(1) })}
                onPointerDown={(e) => startDrag(e, i, 'move')}
                onKeyDown={(e) => {
                  if (e.key === 'Delete' || e.key === 'Backspace') {
                    e.preventDefault();
                    e.stopPropagation();
                    removeAudio(i);
                  } else if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    select(i);
                  }
                }}
              >
                <span className="msoundname">{isScorePath(c.src) && scoreEnabled() && <span className="msoundtag">{t('motion.sound.scoreTag')}</span>}{nameOf(c.src)}</span>
                <span className="msoundlen">{len.toFixed(1)}s</span>
                <span className="msoundedge left" onPointerDown={(e) => startDrag(e, i, 'left')} aria-hidden="true" />
                <span className="msoundedge right" onPointerDown={(e) => startDrag(e, i, 'right')} aria-hidden="true" />
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
