import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MOTION_PRESETS, animDefaults, formatAnim, type AnimSpec, type MotionPreset } from '@dc/core';
import { useStore } from '../../store';

/** Presets that make sense in each direction: `erase` is an exit, `type` and `count` are entrances. */
const PRESETS: Record<'in' | 'out', readonly MotionPreset[]> = {
  in: MOTION_PRESETS.filter((p) => p !== 'erase'),
  out: MOTION_PRESETS.filter((p) => p !== 'type' && p !== 'count'),
};

/**
 * The entrance or exit preset as a button that opens a grid of presets
 * (`.design/motion-stack.md` §6, motion-editing.md §3.5): pointing at one (or
 * moving the focus to it) replays the element with it on the stage, from
 * `start`; nothing is written until a click. Without `onPick` it only shows.
 */
export function PresetPicker({
  dir,
  spec,
  file,
  tid,
  start,
  onPick,
}: {
  dir: 'in' | 'out';
  spec: AnimSpec | null;
  file: string;
  tid: number;
  /** where the entrance or exit starts in the scene (its automatic time when none is written) */
  start: number;
  onPick?: (preset: MotionPreset | null) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const name = dir === 'in' ? 'data-in' : 'data-out';
  const preview = (p: MotionPreset | null) => {
    if (!p) return useStore.setState({ motionPreview: null });
    const d = animDefaults(p, dir);
    const value = formatAnim({ preset: p, duration: d.duration, start, easing: d.easing }, dir);
    useStore.setState({ motionPreview: { file, tid, name, value, from: Math.max(0, start - 120), to: start + d.duration } });
  };
  // nothing tried stays on the stage once the picker goes
  useEffect(() => () => useStore.setState({ motionPreview: null }), []);
  const label = dir === 'in' ? t('motion.presets.pick') : t('motion.presets.pickLeave');
  return (
    <div className="mpresets">
      <button className="sel-inp mpreset-btn" aria-expanded={open} aria-label={label} title={t('motion.presets.hint')} disabled={!onPick} onClick={() => setOpen(!open)}>
        {spec?.preset ?? t('motion.anim.none')}
      </button>
      {open && onPick && (
        <div
          className="mpreset-grid"
          role="group"
          aria-label={label}
          onPointerLeave={() => preview(null)}
          onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && preview(null)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            preview(null);
            setOpen(false);
          }}
        >
          <button className={`chip${!spec ? ' on' : ''}`} aria-pressed={!spec} onPointerEnter={() => preview(null)} onClick={() => (preview(null), setOpen(false), onPick(null))}>
            {t('motion.anim.none')}
          </button>
          {PRESETS[dir].map((p) => (
            <button
              key={p}
              className={`chip${spec?.preset === p ? ' on' : ''}`}
              aria-pressed={spec?.preset === p}
              title={spec?.preset === p ? t('motion.presets.current', { preset: p }) : undefined}
              onPointerEnter={() => preview(p)}
              onFocus={() => preview(p)}
              onClick={() => {
                preview(null);
                setOpen(false);
                onPick(p);
              }}
            >
              {p}
            </button>
          ))}
          <p className="hint mpreset-hint">{t('motion.presets.hint')}</p>
        </div>
      )}
    </div>
  );
}
