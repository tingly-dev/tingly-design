import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { clampCrop, coverCrop, isFullCrop, FULL_CROP, type CropRect, type NoteEntry } from '@dc/core';
import { updateNote } from '../../actions';
import { useStore } from '../../store';

/**
 * Cropping an image item in place (`.design/image-crop.md`). The element's
 * frame is the crop window: the whole picture is drawn around it and dimmed
 * outside, dragging the picture pans the framing, the eight handles resize the
 * window, and Apply writes one normalized `crop` rectangle (one undo step).
 * Nothing is written while cropping; Escape cancels.
 */

type Frame = { x: number; y: number; w: number; h: number };
type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const MIN_FRAME = 24; // canvas px
const round = (v: number, p = 1000) => Math.round(v * p) / p;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** "3:2" when the two sides reduce to small numbers, else "1.85:1". */
function ratioText(w: number, h: number): string {
  if (!(w > 0 && h > 0)) return '';
  const a = Math.round(w);
  const b = Math.round(h);
  const g = gcd(a, b);
  if (a / g <= 40 && b / g <= 40) return `${a / g}:${b / g}`;
  return w >= h ? `${(w / h).toFixed(2)}:1` : `1:${(h / w).toFixed(2)}`;
}

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export function CropEditor({ id, note, natural, src }: { id: string; note: NoteEntry; natural: { w: number; h: number } | null; src: string }) {
  const { t } = useTranslation();
  const zoom = useStore((s) => s.view.zoom);
  const nw = natural?.w || note.w || 1;
  const nh = natural?.h || note.h || 1;

  const initial = useMemo(() => {
    const rect = note.crop ? clampCrop(note.crop) : coverCrop(nw, nh, note.w ?? nw, note.h ?? nh);
    const frame: Frame = { x: note.x, y: note.y, w: note.w ?? nw, h: note.h ?? nh };
    const scale = frame.w / (rect.w * nw);
    return { rect, frame, scale };
  }, [id]); // entering a different item starts fresh

  const [rect, setRect] = useState<CropRect>(initial.rect);
  const [frame, setFrame] = useState<Frame>(initial.frame);
  const [scale, setScale] = useState(initial.scale);
  // the locked display aspect (w/h), null = free
  const [ratio, setRatio] = useState<number | null>(null);

  const surface = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const live = useRef({ rect, frame, scale });
  live.current = { rect, frame, scale };
  const closed = useRef(false);

  const imgW = nw * scale;
  const imgH = nh * scale;

  const close = () => {
    if (closed.current) return;
    closed.current = true;
    useStore.setState({ cropping: null });
  };

  const apply = () => {
    if (closed.current) return;
    const r = { x: round(rect.x, 1e4), y: round(rect.y, 1e4), w: round(rect.w, 1e4), h: round(rect.h, 1e4) };
    const x = Math.round(frame.x);
    const y = Math.round(frame.y);
    const w = Math.max(MIN_FRAME, Math.round(frame.w));
    const h = Math.max(MIN_FRAME, Math.round(frame.h));
    closed.current = true;
    updateNote(
      id,
      (n) => {
        if (isFullCrop(r)) delete n.crop;
        else n.crop = r;
        n.x = x;
        n.y = y;
        n.w = w;
        n.h = h;
      },
      isFullCrop(r) ? 'crop reset' : 'cropped',
    );
    useStore.setState({ cropping: null });
  };

  // ---------------------------------------------------------------- geometry

  /** A screen-point delta in the picture's own axes (the item may be rotated or flipped). */
  const local = (dxScreen: number, dyScreen: number) => {
    const dx = dxScreen / zoom;
    const dy = dyScreen / zoom;
    const rad = ((note.rotate ?? 0) * Math.PI) / 180;
    const lx = dx * Math.cos(rad) + dy * Math.sin(rad);
    const ly = -dx * Math.sin(rad) + dy * Math.cos(rad);
    return { x: note.flipX ? -lx : lx, y: note.flipY ? -ly : ly };
  };

  /** Move the picture under the fixed frame; the crop rectangle moves the other way. */
  const pan = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    const base = live.current.rect;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const d = local(ev.clientX - sx, ev.clientY - sy);
      if (!moved && Math.abs(d.x) + Math.abs(d.y) < 1) return;
      moved = true;
      setRect({
        ...base,
        x: Math.min(Math.max(0, base.x - d.x / (nw * live.current.scale)), 1 - base.w),
        y: Math.min(Math.max(0, base.y - d.y / (nh * live.current.scale)), 1 - base.h),
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** Drag one of the eight handles: the frame edge moves over the picture (the picture itself stays put). */
  const resize = (e: React.PointerEvent, handle: Handle) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    const f0 = { ...live.current.frame };
    const r0 = { ...live.current.rect };
    const s = live.current.scale;
    const iw = nw * s;
    const ih = nh * s;
    // the picture's top-left is fixed for the drag
    const ix = f0.x - r0.x * iw;
    const iy = f0.y - r0.y * ih;
    const move = (ev: PointerEvent) => {
      const d = local(ev.clientX - sx, ev.clientY - sy);
      let L = f0.x;
      let T = f0.y;
      let R = f0.x + f0.w;
      let B = f0.y + f0.h;
      if (handle.includes('e')) R = Math.max(L + MIN_FRAME, f0.x + f0.w + d.x);
      if (handle.includes('w')) L = Math.min(R - MIN_FRAME, f0.x + d.x);
      if (handle.includes('s')) B = Math.max(T + MIN_FRAME, f0.y + f0.h + d.y);
      if (handle.includes('n')) T = Math.min(B - MIN_FRAME, f0.y + d.y);
      if (ratio !== null) {
        const cw = R - L;
        const ch = B - T;
        const wantsH = !handle.includes('n') && !handle.includes('s');
        const wantsW = !handle.includes('e') && !handle.includes('w');
        if (wantsH) {
          // left/right only: keep the vertical centre
          const cy = (T + B) / 2;
          const h = cw / ratio;
          T = cy - h / 2;
          B = cy + h / 2;
        } else if (wantsW) {
          const cx = (L + R) / 2;
          const w = ch * ratio;
          L = cx - w / 2;
          R = cx + w / 2;
        } else {
          // a corner: the anchor is the opposite corner
          let w = cw;
          let h = ch;
          if (w / h > ratio) h = w / ratio;
          else w = h * ratio;
          if (handle.includes('w')) L = R - w;
          else R = L + w;
          if (handle.includes('n')) T = B - h;
          else B = T + h;
        }
      }
      // keep the window over the picture
      L = Math.max(ix, L);
      T = Math.max(iy, T);
      R = Math.min(ix + iw, R);
      B = Math.min(iy + ih, B);
      if (R - L < MIN_FRAME || B - T < MIN_FRAME) return;
      const nextFrame = { x: L, y: T, w: R - L, h: B - T };
      const nextRect = { x: (L - ix) / iw, y: (T - iy) / ih, w: (R - L) / iw, h: (B - T) / ih };
      setFrame(nextFrame);
      setRect(clampCrop(nextRect, 1e-4));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** Zoom the framing: a smaller rectangle of the picture in the same frame. */
  const zoomTo = (next: number) => {
    const { rect: r, frame: f, scale: s } = live.current;
    const w = Math.min(1, Math.max(Math.max(0.01, 8 / nw), next));
    const h = ratio !== null ? (w * nw) / (ratio * nh) : r.h * (w / r.w);
    if (!(h > 0) || h > 1) return;
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const nextRect = clampCrop({ x: cx - w / 2, y: cy - h / 2, w, h }, 1e-4);
    // the frame stays; the picture's scale follows the new window
    setRect(nextRect);
    setScale(f.w / (nextRect.w * nw));
    setFrame({ ...f, h: nextRect.h * nh * (f.w / (nextRect.w * nw)) });
  };

  const pickRatio = (r: number | null | 'original') => {
    if (r === 'original') {
      const f = { ...live.current.frame };
      const s = f.w / nw;
      setRatio(nw / nh);
      setRect({ ...FULL_CROP });
      setScale(s);
      setFrame({ ...f, h: nh * s });
      return;
    }
    if (r === null) {
      setRatio(null);
      return;
    }
    setRatio(r);
    const f = { ...live.current.frame };
    const cur = live.current.rect;
    let w = cur.w;
    let h = (w * nw) / (r * nh);
    if (h > 1) {
      h = 1;
      w = (h * r * nh) / nw;
    }
    const cx = cur.x + cur.w / 2;
    const cy = cur.y + cur.h / 2;
    const next = clampCrop({ x: cx - w / 2, y: cy - h / 2, w, h }, 1e-4);
    setRect(next);
    setFrame({ ...f, w: next.w * nw * live.current.scale, h: next.h * nh * live.current.scale });
  };

  const reset = () => {
    const f = { ...live.current.frame };
    const s = f.w / nw;
    setRatio(null);
    setRect({ ...FULL_CROP });
    setScale(s);
    setFrame({ ...f, h: nh * s });
  };

  // ---------------------------------------------------------------- keys and outside clicks

  useEffect(() => {
    surface.current?.focus();
    // leaving (Apply, Escape, or the item disappearing under an outside edit) must not leave the keyboard captured
    return () => useStore.setState((s) => (s.cropping === id ? { cropping: null } : {}));
  }, [id]);

  useEffect(() => {
    const inField = (el: EventTarget | null) => el instanceof HTMLElement && !!el.closest('input, select, textarea, [contenteditable]');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (inField(e.target)) return;
      const { rect: r } = live.current;
      const step = e.shiftKey ? 10 : 1;
      if (e.key === 'Enter') apply();
      else if (e.key === 'ArrowLeft') setRect({ ...r, x: Math.max(0, r.x - step / (nw * live.current.scale)) });
      else if (e.key === 'ArrowRight') setRect({ ...r, x: Math.min(1 - r.w, r.x + step / (nw * live.current.scale)) });
      else if (e.key === 'ArrowUp') setRect({ ...r, y: Math.max(0, r.y - step / (nh * live.current.scale)) });
      else if (e.key === 'ArrowDown') setRect({ ...r, y: Math.min(1 - r.h, r.y + step / (nh * live.current.scale)) });
      else if (e.key === '+' || e.key === '=') zoomTo(live.current.rect.w / 1.25);
      else if (e.key === '-') zoomTo(live.current.rect.w * 1.25);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (surface.current?.contains(target) || bar.current?.contains(target)) return;
      // a click outside the crop window applies, as it does in a design tool
      e.preventDefault();
      e.stopPropagation();
      apply();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
    };
  });

  // ---------------------------------------------------------------- drawing

  const shown = ratioText(rect.w * nw, rect.h * nh);
  const handleAt = (h: Handle): React.CSSProperties => {
    const s = 10 / zoom;
    const half = -s / 2;
    const pos: React.CSSProperties = { width: s, height: s, borderWidth: 1.5 / zoom };
    if (h.includes('w')) pos.left = half;
    if (h.includes('e')) pos.right = half;
    if (h.includes('n')) pos.top = half;
    if (h.includes('s')) pos.bottom = half;
    if (h === 'n' || h === 's') {
      pos.left = 'calc(50% - ' + s / 2 + 'px)';
      pos.right = undefined;
    }
    if (h === 'e' || h === 'w') {
      pos.top = 'calc(50% - ' + s / 2 + 'px)';
      pos.bottom = undefined;
    }
    pos.cursor = `${h}-resize`;
    return pos;
  };

  const transform = [note.rotate ? `rotate(${note.rotate}deg)` : '', note.flipX ? 'scaleX(-1)' : '', note.flipY ? 'scaleY(-1)' : ''].filter(Boolean).join(' ');

  return (
    <>
      <div
        ref={surface}
        className="cropsurf"
        style={{ left: frame.x - note.x, top: frame.y - note.y, width: frame.w, height: frame.h, transform: transform || undefined }}
        onPointerDown={pan}
        role="group"
        aria-label={t('canvas.crop.label')}
        tabIndex={-1}
      >
        <img
          src={src}
          alt=""
          draggable={false}
          style={{ position: 'absolute', left: -rect.x * imgW, top: -rect.y * imgH, width: imgW, height: imgH, objectFit: 'fill', maxWidth: 'none', pointerEvents: 'none', userSelect: 'none' }}
        />
        <div className="cropsurf-dim" />
        <div className="cropsurf-edge" />
        {HANDLES.map((h) => (
          <div key={h} data-handle={h} className="cropsurf-handle" style={handleAt(h)} onPointerDown={(e) => resize(e, h)} />
        ))}
      </div>
      {createPortal(
        <div
        ref={bar}
        className="cropbar"
        style={{ position: 'fixed', left: '50%', top: 66, transform: 'translateX(-50%)' }}
        role="toolbar"
        aria-label={t('canvas.crop.label')}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="cropbar-ratios">
          <select
            aria-label={t('canvas.crop.ratio')}
            value={isFullCrop(rect) ? 'original' : ratio === null ? 'free' : ratio === 1 ? 'square' : ratio === 4 / 3 ? 'fourThree' : ratio === 16 / 9 ? 'sixteenNine' : 'free'}
            onChange={(e) => {
              const v = e.currentTarget.value;
              pickRatio(v === 'original' ? 'original' : v === 'free' ? null : v === 'square' ? 1 : v === 'fourThree' ? 4 / 3 : 16 / 9);
            }}
          >
            <option value="free">{t('canvas.crop.ratios.free')}</option>
            <option value="square">{t('canvas.crop.ratios.square')}</option>
            <option value="fourThree">{t('canvas.crop.ratios.fourThree')}</option>
            <option value="sixteenNine">{t('canvas.crop.ratios.sixteenNine')}</option>
            <option value="original">{t('canvas.crop.ratios.original')}</option>
          </select>
        </div>
        <span className="sep" />
        <button className="ib sm" title={t('canvas.crop.zoomOut')} aria-label={t('canvas.crop.zoomOut')} onClick={() => zoomTo(rect.w * 1.25)}>
          −
        </button>
        <input
          type="range"
          aria-label={t('canvas.crop.zoom')}
          min={0}
          max={6}
          step={0.05}
          value={Math.min(6, Math.max(0, Math.log2(1 / rect.w)))}
          onChange={(e) => zoomTo(1 / 2 ** Number(e.currentTarget.value))}
        />
        <button className="ib sm" title={t('canvas.crop.zoomIn')} aria-label={t('canvas.crop.zoomIn')} onClick={() => zoomTo(rect.w / 1.25)}>
          +
        </button>
        <span className="cropbar-info">
          {t('canvas.crop.size', { w: nw, h: nh })}
          {shown ? ` · ${shown}` : ''}
        </span>
        <span className="sep" />
        <button className="btn sm" onClick={reset}>
          {t('canvas.crop.reset')}
        </button>
        <button className="btn sm" onClick={close}>
          {t('canvas.crop.cancel')}
        </button>
        <button className="btn sm primary" onClick={apply}>
          {t('canvas.crop.apply')}
        </button>
        </div>,
        document.body,
      )}
    </>
  );
}
