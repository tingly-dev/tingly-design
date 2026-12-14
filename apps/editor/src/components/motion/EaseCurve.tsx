import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CURVE_CHIPS, MAX_EDIT_BOUNCE, bounceOf, bounceToken, curvePoints, curveRange, easingOf } from '@dc/core';
import { listenDrag } from './drag';

const W = 220;
const H = 84;
const PAD = 8;

/**
 * An easing drawn as its curve, exactly as it plays (core `easeAt` through
 * `curvePoints`), with the common curves as chips and, on a spring, a bounce
 * handle at the curve's peak that drags up for more overshoot (writes
 * `spring(b)`, or the named spring it lands on). One component for viewing
 * and editing: without `onChange` it only draws (`.design/motion-stack.md` §6).
 */
export function EaseCurve({ token, onChange, label }: { token: string; onChange?: (token: string) => void; label: string }) {
  const { t } = useTranslation();
  const editable = !!onChange;
  // a bounce being dragged, drawn before it is written
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft !== null ? bounceToken(draft) : token;
  const css = easingOf(shown) ?? 'linear';
  const pts = curvePoints(css, 64);
  const { min, max } = curveRange(pts);
  const sx = (p: number) => PAD + p * (W - 2 * PAD);
  const sy = (v: number) => H - PAD - ((v - min) / Math.max(1e-6, max - min)) * (H - 2 * PAD);
  const d = pts.map((q, i) => `${i ? 'L' : 'M'}${sx(q.p).toFixed(1)},${sy(q.v).toFixed(1)}`).join('');
  const bounce = bounceOf(shown);
  const peak = pts.reduce((a, b) => (b.v > a.v ? b : a), pts[0]);
  const handle = bounce !== null ? { x: sx(bounce > 0.01 ? peak.p : 0.5), y: sy(bounce > 0.01 ? peak.v : 1) } : null;
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (field.current && document.activeElement !== field.current && bounce !== null) field.current.value = String(bounce);
  }, [bounce]);

  const dragBounce = (e: React.PointerEvent) => {
    if (!onChange || bounce === null) return;
    e.preventDefault();
    e.stopPropagation();
    const y0 = e.clientY;
    const b0 = bounce;
    let last = b0;
    const move = (ev: PointerEvent) => {
      // 100 px of drag spans the whole range the handle writes
      last = Math.min(MAX_EDIT_BOUNCE, Math.max(0, b0 + ((y0 - ev.clientY) / 100) * MAX_EDIT_BOUNCE));
      setDraft(last);
    };
    const end = (commit: boolean) => {
      setDraft(null);
      if (commit && last !== b0) onChange(bounceToken(last));
    };
    listenDrag(move, end);
  };

  return (
    <div className={`mcurve${editable ? '' : ' readonly'}`} role="group" aria-label={label}>
      <svg className="mcurve-graph" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={t('motion.curve.graph', { token: shown })}>
        <line className="mcurve-base" x1={sx(0)} y1={sy(0)} x2={sx(1)} y2={sy(0)} />
        <line className="mcurve-base" x1={sx(0)} y1={sy(1)} x2={sx(1)} y2={sy(1)} />
        <path className="mcurve-line" d={d} />
        {handle && (
          <circle
            className="mcurve-handle"
            cx={handle.x}
            cy={handle.y}
            r={5}
            role={editable ? 'slider' : undefined}
            tabIndex={editable ? 0 : undefined}
            aria-label={t('motion.curve.bounce')}
            aria-valuemin={0}
            aria-valuemax={MAX_EDIT_BOUNCE}
            aria-valuenow={bounce ?? 0}
            onPointerDown={dragBounce}
            onKeyDown={(e) => {
              if (!onChange || bounce === null || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
              e.preventDefault();
              e.stopPropagation();
              onChange(bounceToken(bounce + (e.key === 'ArrowUp' ? 0.05 : -0.05)));
            }}
          >
            <title>{t('motion.curve.bounceHint')}</title>
          </circle>
        )}
      </svg>
      <div className="mcurve-chips" role="group" aria-label={t('motion.curve.chips')}>
        {CURVE_CHIPS.map((c) => (
          <button key={c} className={`chip${shown === c ? ' on' : ''}`} aria-pressed={shown === c} disabled={!editable} onClick={() => onChange?.(c)}>
            {c}
          </button>
        ))}
      </div>
      {bounce !== null ? (
        <label className="mcurve-bounce" title={t('motion.curve.bounceHint')}>
          {t('motion.curve.bounce')}
          <input
            ref={field}
            className="input"
            defaultValue={String(bounce)}
            inputMode="decimal"
            disabled={!editable}
            aria-label={t('motion.curve.bounceField')}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
            onBlur={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && onChange && bounceToken(v) !== token) onChange(bounceToken(v));
              else e.target.value = String(bounce);
            }}
          />
          <code className="hint">{shown}</code>
        </label>
      ) : (
        !(CURVE_CHIPS as readonly string[]).includes(shown) && <span className="hint">{t('motion.curve.custom', { token: shown })}</span>
      )}
    </div>
  );
}
