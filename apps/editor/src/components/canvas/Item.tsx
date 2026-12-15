import { memo, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { bindWindowDrag } from '../windowDrag';
import { LINK_CARD, NOTE_SIZES, isShape, lockAxis, noteBox, readModifiers, type NoteEntry } from '@dc/core';
import { canvasOf, useStore } from '../../store';
import { editCanvas } from '../../editEngine';
import { addNote, startCrop, updateNote } from '../../actions';
import { api } from '../../api';
import { boardAt, landNoteOnBoard } from '../../canvasMove';
import { toCanvas } from './view';
import { CropEditor } from './CropEditor';
import { LinkCardBody, openLink } from './LinkCard';

export const TEXT_COLORS: Record<string, string> = {
  default: '#2a2924',
  gray: '#5f5e59',
  red: '#b42318',
  orange: '#b54708',
  green: '#1f7a43',
  teal: '#0e7c7b',
  blue: '#1f55c4',
  purple: '#6d4fd8',
  pink: '#b4236c',
};

/** The default near-black of pens, lines and titles reads as the theme's ink, so it stays visible on a dark canvas. */
const INKS = new Set(['#1d1d1b', '#2a2924', '#000', '#000000', 'black']);
export const inkOf = (c: string | undefined) => (!c || INKS.has(c.trim().toLowerCase()) ? 'var(--ink)' : c);

export function sizeOf(n: NoteEntry): number {
  if (typeof n.size === 'number') return n.size;
  if (typeof n.size === 'string' && n.size in NOTE_SIZES) return NOTE_SIZES[n.size as keyof typeof NOTE_SIZES];
  return n.kind === 'title1' ? 72 : 14;
}

function shapeStyle(n: NoteEntry): CSSProperties {
  const css: Record<string, string> = { ...(n.css ?? {}) };
  delete css.stroke;
  delete css['stroke-width'];
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(css)) out[k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
  const t = [n.rotate ? `rotate(${n.rotate}deg)` : '', n.flipX ? 'scaleX(-1)' : '', n.flipY ? 'scaleY(-1)' : ''].filter(Boolean).join(' ');
  if (t) out.transform = t;
  return out as CSSProperties;
}

function ArrowSvg({ n }: { n: NoteEntry }) {
  const x2 = n.x2 ?? n.x;
  const y2 = n.y2 ?? n.y;
  const pad = 12;
  const minX = Math.min(n.x, x2) - pad;
  const minY = Math.min(n.y, y2) - pad;
  const w = Math.abs(x2 - n.x) + pad * 2;
  const h = Math.abs(y2 - n.y) + pad * 2;
  const stroke = inkOf(n.css?.stroke);
  const sw = Number(n.css?.['stroke-width'] ?? 2);
  const end = n.kind === 'arrow' ? (n.headEnd ?? 'filled') : 'none';
  const start = n.headStart ?? 'none';
  const head = (id: string, kind: string) =>
    kind === 'none' ? null : (
      <marker id={id} orient="auto-start-reverse" markerWidth="10" markerHeight="10" refX="8" refY="5" markerUnits="userSpaceOnUse" overflow="visible">
        {kind === 'open' ? <path d="M1 1 L8 5 L1 9" fill="none" style={{ stroke }} strokeWidth={sw} /> : <path d="M0 0 L10 5 L0 10 Z" style={{ fill: stroke }} />}
      </marker>
    );
  const key = `${n.x}-${n.y}-${x2}-${y2}`.replace(/\./g, '_');
  return (
    <svg width={w} height={h} style={{ position: 'absolute', left: minX - n.x, top: minY - n.y }} aria-hidden="true">
      <defs>
        {head(`hs-${key}`, start)}
        {head(`he-${key}`, end)}
      </defs>
      <line
        x1={n.x - minX}
        y1={n.y - minY}
        x2={x2 - minX}
        y2={y2 - minY}
        style={{ stroke }}
        strokeWidth={sw}
        strokeLinecap="round"
        markerStart={start === 'none' ? undefined : `url(#hs-${key})`}
        markerEnd={end === 'none' ? undefined : `url(#he-${key})`}
      />
      {/* a wide invisible stroke so the line is easy to grab */}
      <line x1={n.x - minX} y1={n.y - minY} x2={x2 - minX} y2={y2 - minY} stroke="transparent" strokeWidth={14} style={{ pointerEvents: 'stroke' }} />
    </svg>
  );
}

type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'e' | 'p1' | 'p2';

/** A note, title or shape from canvas.json `notes`. */
export const CanvasItem = memo(function CanvasItem({ id, note }: { id: string; note: NoteEntry }) {
  const { t } = useTranslation();
  const selected = useStore((s) => s.selection?.kind === 'note' && s.selection.id === id);
  const editing = useStore((s) => s.editingNote === id);
  const mode = useStore((s) => s.mode);
  const tool = useStore((s) => s.tool);
  const project = useStore((s) => s.project);
  const cropping = useStore((s) => s.cropping === id);
  const [live, setLive] = useState<NoteEntry | null>(null);
  const [dimmed, setDimmed] = useState(false);
  // Escape cancels this edit: the blur it triggers must not commit what was typed
  const cancelled = useRef(false);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);

  if (typeof note.x !== 'number' || typeof note.y !== 'number') return null;
  const n = live ?? note;
  const line = n.kind === 'line' || n.kind === 'arrow';
  const shape = isShape(n);
  const title = n.kind === 'title1';
  const link = n.kind === 'link';

  /** Move or resize with the pointer; commits one edit on release. A move dropped on an artboard becomes its child. */
  const drag = (e: React.PointerEvent, handle: Handle | 'move') => {
    if (e.button !== 0 || mode === 'play' || tool !== 'select' || cropping) return;
    e.stopPropagation();
    e.preventDefault();
    useStore.setState({ selection: { kind: 'note', id } });
    if (editing || note.locked) return;
    const element = e.currentTarget as HTMLElement;
    const sx = e.clientX;
    const sy = e.clientY;
    const zoom = useStore.getState().view.zoom;
    const base = structuredClone(note);
    const box0 = noteBox(base);
    const canvasBox = document.querySelector('.canvas')?.getBoundingClientRect() ?? null;
    const startPage = canvasBox ? toCanvas(e.clientX - canvasBox.left, e.clientY - canvasBox.top) : { x: box0.x, y: box0.y };
    const grab = { x: startPage.x - box0.x, y: startPage.y - box0.y };
    let cur: NoteEntry = base;
    let moved = false;
    let captured = false;
    // the artboard the pointer is over (its highlight is drawn by the canvas from `moveDrag`)
    let over: string | null = null;
    let overLocked = false;
    let dropPlace = { x: box0.x, y: box0.y };
    let duplicate = readModifiers(e, 'move').duplicate;
    let axisLock = readModifiers(e, 'move').axisLock;
    let raf = 0;
    let pending: PointerEvent | null = null;
    document.querySelector('.app')?.classList.add('dragging');
    const clearDrop = (keepDimmed = false) => {
      over = null;
      overLocked = false;
      if (!keepDimmed) setDimmed(false);
      if (useStore.getState().moveDrag?.note === id) useStore.setState({ moveDrag: null });
    };

    /** One pointer position: over an artboard the note stays put and the target lights up; elsewhere it follows. */
    const apply = (ev: PointerEvent) => {
      const mods = readModifiers(ev, 'move');
      const rawDx = Math.round((ev.clientX - sx) / zoom);
      const rawDy = Math.round((ev.clientY - sy) / zoom);
      if (!moved && Math.abs(rawDx) + Math.abs(rawDy) < 2) return;
      if (!moved) {
        moved = true;
        setDimmed(false);
      }
      if (!captured) {
        // the pointer keeps reporting to this document after it leaves the note (and over an artboard's iframe)
        try {
          element.setPointerCapture(ev.pointerId);
        } catch {
          // no capture: the note still follows the pointer while it is under it
        }
        captured = true;
      }
      if (handle === 'move' && canvasBox && !link) {
        const page = toCanvas(ev.clientX - canvasBox.left, ev.clientY - canvasBox.top);
        const target = boardAt(page.x, page.y, '');
        duplicate = mods.duplicate;
        axisLock = mods.axisLock;
        if (target) {
          const locked = !!canvasOf(useStore.getState()).boards[target]?.locked;
          // Shift keeps the movement on one axis, as an element dragged out of an artboard does
          let px = page.x - grab.x;
          let py = page.y - grab.y;
          if (axisLock) {
            if (Math.abs(px - box0.x) >= Math.abs(py - box0.y)) py = box0.y;
            else px = box0.x;
          }
          over = target;
          overLocked = locked;
          dropPlace = { x: px, y: py };
          setLive(null);
          setDimmed(true);
          useStore.setState({
            moveDrag: {
              from: '',
              note: id,
              tid: 0,
              rect: { x: 0, y: 0, w: box0.w, h: box0.h },
              width: box0.w,
              at: page,
              grab,
              origin: { x: box0.x, y: box0.y },
              place: dropPlace,
              target,
              targetLocked: locked,
              duplicate,
              axisLock,
            },
          });
          return;
        }
      }
      clearDrop();
      const c = structuredClone(base);
      if (handle === 'move') {
        const { dx, dy } = lockAxis(rawDx, rawDy, readModifiers(ev, 'move').axisLock);
        c.x += dx;
        c.y += dy;
        if (c.x2 !== undefined) c.x2 += dx;
        if (c.y2 !== undefined) c.y2 += dy;
      } else if (handle === 'p1') {
        c.x += rawDx;
        c.y += rawDy;
      } else if (handle === 'p2') {
        c.x2 = (c.x2 ?? c.x) + rawDx;
        c.y2 = (c.y2 ?? c.y) + rawDy;
      } else if (handle === 'e') {
        const before = c.w ?? 240;
        c.w = Math.max(80, before + rawDx);
        if (readModifiers(ev, 'resize').fromCenter) c.x += Math.round((before - c.w) / 2);
      } else {
        const mods = readModifiers(ev, 'resize');
        const b = noteBox(base);
        let { x, y, w, h } = b;
        if (handle.includes('e')) w = Math.max(8, b.w + rawDx);
        if (handle.includes('s')) h = Math.max(8, b.h + rawDy);
        if (handle.includes('w')) {
          w = Math.max(8, b.w - rawDx);
          x = b.x + b.w - w;
        }
        if (handle.includes('n')) {
          h = Math.max(8, b.h - rawDy);
          y = b.y + b.h - h;
        }
        if (mods.keepRatio && (shape || note.kind === 'image')) {
          const k = Math.max(w / b.w, h / b.h);
          w = Math.round(b.w * k);
          h = Math.round(b.h * k);
        }
        // a cropped picture keeps its aspect: the frame scales evenly, so the stored crop never stretches
        if (note.kind === 'image' && note.crop) {
          const k = Math.abs(w / b.w - 1) >= Math.abs(h / b.h - 1) ? w / b.w : h / b.h;
          w = Math.max(8, Math.round(b.w * k));
          h = Math.max(8, Math.round(b.h * k));
        }
        if (mods.fromCenter) {
          x = Math.round(b.x + (b.w - w) / 2);
          y = Math.round(b.y + (b.h - h) / 2);
        } else {
          if (handle.includes('w')) x = b.x + b.w - w;
          if (handle.includes('n')) y = b.y + b.h - h;
        }
        Object.assign(c, { x, y, w, h });
      }
      cur = c;
      setLive(c);
    };
    // one update per frame: a pointer that reports faster than the display does not re-render the note each event
    const move = (ev: PointerEvent) => {
      pending = ev;
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          const pendingEv = pending;
          pending = null;
          if (pendingEv) apply(pendingEv);
        });
      }
    };

    const release = (keepDimmed = false) => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      pending = null;
      detach();
      window.removeEventListener('keydown', key);
      if (captured) {
        try {
          element.releasePointerCapture(e.pointerId);
        } catch {
          // capture was never taken
        }
      }
      document.querySelector('.app')?.classList.remove('dragging');
      clearDrop(keepDimmed);
    };

    const up = (ev: PointerEvent) => {
      // the last point before release is the drop: flush the frame that was waiting
      if (pending) {
        const pendingEv = pending;
        pending = null;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        apply(pendingEv);
      }
      const target = over;
      const locked = overLocked;
      const place = dropPlace;
      const wasMoved = moved;
      duplicate = readModifiers(ev, 'move').duplicate;
      if (!wasMoved) return release();
      setLive(null);
      if (target && !locked) {
        // the canvas item becomes markup in the target artboard; one undo group takes it back. Kept
        // dimmed until the write lands so the note does not flash at its old spot meanwhile.
        release(true);
        const pointer = canvasBox ? toCanvas(ev.clientX - canvasBox.left, ev.clientY - canvasBox.top) : undefined;
        void landNoteOnBoard(id, target, place, duplicate, pointer).then(() => setDimmed(false));
        return;
      }
      release();
      if (target && locked) return;
      // Alt drags a copy: the original stays where it was and the copy lands under the pointer
      if (duplicate && handle === 'move') {
        addNote({ ...base, ...pick(cur) });
        return;
      }
      editCanvas((cv) => {
        if (cv.notes[id]) cv.notes[id] = { ...cv.notes[id], ...pick(cur) };
      }, `${id} ${handle === 'move' ? 'moved' : 'resized'}`);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      setLive(null);
      release();
    };

    // a lost pointer or a blurred window leaves the note where it started
    const cancel = () => {
      setLive(null);
      release();
    };

    const detach = bindWindowDrag({ move, up, cancel, blur: cancel });
    window.addEventListener('keydown', key);
  };

  const commitText = (text: string, cancel = false) => {
    useStore.setState({ editingNote: null });
    if (!note.text?.trim() && (cancel || !text.trim())) {
      // a note made only to be typed into does not stay behind empty
      editCanvas((c) => void delete c.notes[id], `${id} removed (empty)`, false);
      useStore.setState({ selection: null });
      return;
    }
    if (!cancel && text !== note.text) updateNote(id, { text }, 'text');
  };

  /** A note's textarea finishes like text edited in place on an artboard (`.design/text-editing.md`):
   *  Enter writes a line break, ⌘/Ctrl+Enter finishes, Escape cancels, a blur commits — and an IME's
   *  own Enter/Escape belongs to the composition, never to this edit. */
  const noteKeys = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelled.current = true;
      e.currentTarget.blur();
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.currentTarget.blur();
    }
  };

  const noteBlur = (e: React.FocusEvent<HTMLTextAreaElement>) => {
    const cancel = cancelled.current;
    cancelled.current = false;
    commitText(e.currentTarget.value, cancel);
  };

  const handles: Handle[] = line ? ['p1', 'p2'] : shape ? ['nw', 'ne', 'sw', 'se'] : title || link ? [] : ['e'];
  // screen-constant sizes read `--z`; the canvas writes it on this note when it is selected, so a
  // zoom gesture does not re-render every note (`.design/performance.md`)
  const handleAt = (h: Handle): CSSProperties => {
    const s = 'calc(8px / var(--z, 1))';
    const bw = 'calc(1.5px / var(--z, 1))';
    if (h === 'p1' || h === 'p2') {
      const px = h === 'p1' ? n.x : (n.x2 ?? n.x);
      const py = h === 'p1' ? n.y : (n.y2 ?? n.y);
      return { left: `calc(${px - n.x}px - 4px / var(--z, 1))`, top: `calc(${py - n.y}px - 4px / var(--z, 1))`, width: s, height: s, borderWidth: bw, borderRadius: '50%', cursor: 'move' };
    }
    if (h === 'e') return { right: 'calc(-7px / var(--z, 1))', top: 'calc(50% - 8px / var(--z, 1))', width: s, height: 'calc(16px / var(--z, 1))', borderWidth: bw, cursor: 'ew-resize' };
    return {
      left: h.includes('w') ? 'calc(-4px / var(--z, 1))' : undefined,
      right: h.includes('e') ? 'calc(-4px / var(--z, 1))' : undefined,
      top: h.includes('n') ? 'calc(-4px / var(--z, 1))' : undefined,
      bottom: h.includes('s') ? 'calc(-4px / var(--z, 1))' : undefined,
      width: s,
      height: s,
      borderWidth: bw,
      cursor: h === 'nw' || h === 'se' ? 'nwse-resize' : 'nesw-resize',
    };
  };

  const size = sizeOf(n);
  let body: React.ReactNode;
  let style: CSSProperties = { left: n.x, top: n.y };
  const z = useStore.getState().view.zoom;
  let cls = 'item';
  if (line) {
    body = <ArrowSvg n={n} />;
    style = { ...style, width: 0, height: 0 };
  } else if (n.kind === 'pen') {
    style = { ...style, width: n.w, height: n.h, ...shapeStyle(n) };
    body = (
      <svg width={n.w} height={n.h} viewBox={`0 0 ${n.w} ${n.h}`} aria-hidden="true">
        <path d={n.d} fill="none" style={{ stroke: inkOf(n.css?.stroke) }} strokeWidth={Number(n.css?.['stroke-width'] ?? 3)} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  } else if (n.kind === 'image') {
    const src = n.src && project && !/^(https?:|data:|blob:|\/)/i.test(n.src) ? api.rawBase(project) + n.src : n.src ?? '';
    if (cropping) {
      // the frame is the crop window; the crop surface draws the picture itself
      style = { left: n.x, top: n.y, width: n.w, height: n.h, zIndex: 40 };
      cls += ' cropping';
      body = <CropEditor id={id} note={note} natural={natural} src={src} />;
    } else {
      style = { ...style, width: n.w, height: n.h, ...shapeStyle(n) };
      const crop = n.crop && n.crop.w > 0 && n.crop.h > 0 ? n.crop : null;
      const loaded = (e: React.SyntheticEvent<HTMLImageElement>) => {
        const im = e.currentTarget;
        if (im.naturalWidth && (!natural || natural.w !== im.naturalWidth || natural.h !== im.naturalHeight)) setNatural({ w: im.naturalWidth, h: im.naturalHeight });
      };
      body = crop ? (
        <div className="imgcrop">
          <img
            src={src}
            alt={n.alt ?? ''}
            onLoad={loaded}
            draggable={false}
            style={{
              position: 'absolute',
              left: `${(-crop.x / crop.w) * 100}%`,
              top: `${(-crop.y / crop.h) * 100}%`,
              width: `${100 / crop.w}%`,
              height: `${100 / crop.h}%`,
              objectFit: 'fill',
              display: 'block',
              maxWidth: 'none',
            }}
          />
        </div>
      ) : (
        <img src={src} alt={n.alt ?? ''} onLoad={loaded} style={{ width: '100%', height: '100%', objectFit: (n.css?.['object-fit'] as CSSProperties['objectFit']) ?? 'cover', display: 'block' }} draggable={false} />
      );
    }
  } else if (link) {
    cls += ' linkcard';
    style = { ...style, width: LINK_CARD.w, height: LINK_CARD.h };
    body = <LinkCardBody note={n} />;
  } else if (shape) {
    style = { ...style, width: n.w, height: n.h, ...shapeStyle(n), ...(n.kind === 'oval' ? { borderRadius: '50%' } : {}) };
  } else if (title) {
    cls += ' title1';
    style = {
      ...style,
      width: 'max-content',
      maxWidth: n.maxW ?? 1840,
      fontSize: size,
      fontWeight: n.bold === false ? 400 : 700,
      fontStyle: n.italic ? 'italic' : undefined,
      color: !n.color || n.color === 'default' ? 'var(--ink)' : TEXT_COLORS[n.color],
      minWidth: editing ? 120 : undefined,
    };
    body = editing ? (
      <textarea autoFocus defaultValue={n.text} aria-label={t('canvas.note.titleLabel')} rows={Math.max(1, (n.text ?? '').split('\n').length)} onBlur={noteBlur} onKeyDown={noteKeys} style={{ width: Math.max(160, (n.text?.length ?? 4) * size * 0.95) }} />
    ) : (
      n.text || <span style={{ opacity: 0.35 }}>{t('canvas.text.placeholder')}</span>
    );
  } else {
    cls += ' note';
    const w = n.w ?? 240;
    style = {
      ...style,
      width: w,
      maxHeight: n.maxH ?? Math.round(w * (4 / 3)),
      minHeight: 40,
      fontSize: size,
      fontWeight: n.bold ? 700 : undefined,
      fontStyle: n.italic ? 'italic' : undefined,
      color: TEXT_COLORS[n.color ?? 'default'],
      background: `var(--note-${n.fill ?? 'default'}, var(--note-default))`,
    };
    body = editing ? (
      <textarea autoFocus defaultValue={n.text} aria-label={t('canvas.note.contentLabel')} style={{ minHeight: Math.max(24, size * 1.45 * 3) }} onBlur={noteBlur} onKeyDown={noteKeys} />
    ) : (
      n.text
    );
  }

  return (
    <div
      className={cls}
      style={{
        ...style,
        ...(dimmed ? { opacity: 0.35 } : {}),
        ...(selected ? { ['--ow' as string]: 'calc(1.5px / var(--z, 1))', ['--z' as string]: String(z) } : {}),
        cursor: tool === 'select' && mode === 'edit' ? 'default' : undefined,
      }}
      data-item={id}
      onPointerDown={(e) => drag(e, 'move')}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (mode !== 'edit' || cropping) return;
        useStore.setState({ selection: { kind: 'note', id }, editingNote: null, menu: { x: e.clientX, y: e.clientY } });
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (mode !== 'edit' || note.locked || cropping) return;
        if (n.kind === 'image') startCrop(id);
        else if (link) openLink(n.href);
        else if (!shape && !line) useStore.setState({ editingNote: id, selection: { kind: 'note', id } });
      }}
    >
      {body}
      {selected && !line && !cropping && <div className="sel" style={n.kind === 'oval' ? { borderRadius: '50%' } : undefined} />}
      {selected && !editing && !cropping && !note.locked && mode === 'edit' &&
        handles.map((h) => <div key={h} className="handle" style={handleAt(h)} onPointerDown={(e) => drag(e, h)} />)}
      {selected && line && (
        <svg style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }} width="1" height="1">
          <line x1={0} y1={0} x2={(n.x2 ?? n.x) - n.x} y2={(n.y2 ?? n.y) - n.y} style={{ stroke: 'var(--accent)', strokeWidth: 'calc(1.5px / var(--z, 1))' }} />
        </svg>
      )}
    </div>
  );
});

function pick(n: NoteEntry): Partial<NoteEntry> {
  const out: Partial<NoteEntry> = { x: n.x, y: n.y };
  for (const k of ['x2', 'y2', 'w', 'h'] as const) if (n[k] !== undefined) out[k] = n[k];
  return out;
}
