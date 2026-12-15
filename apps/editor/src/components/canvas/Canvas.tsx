import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { readModifiers, uniqueNoteId } from '@dc/core';
import { useTranslation } from 'react-i18next';
import { bindWindowDrag } from '../windowDrag';
import { addBoard, addNote } from '../../actions';
import { useCanvas, useStore } from '../../store';
import { watchViewGestures, dropLiveView, flushView, handleWheel, liveView, onPage, setViewWriter, toCanvas } from './view';
import { BoardView } from './Board';
import { CanvasItem } from './Item';
import { SectionItem } from './Section';
import { editCanvas } from '../../editEngine';
import { watchCanvas } from './selfCheck';

/** Pan with a two-finger scroll or a drag on empty canvas; zoom with ctrl/⌘ + wheel or a pinch. */
type Draft =
  | { kind: 'box'; tool: 'frame' | 'section' | 'rect' | 'oval'; x0: number; y0: number; x1: number; y1: number }
  | { kind: 'line'; tool: 'line' | 'arrow'; x0: number; y0: number; x1: number; y1: number }
  | { kind: 'pen'; pts: [number, number][] };

const CREATE = new Set(['frame', 'section', 'rect', 'oval', 'line', 'arrow', 'draw', 'note', 'text']);

export function Canvas() {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  // while Claude Code works, an open canvas draws what changed and writes .runs.json for it
  useEffect(() => watchCanvas(), []);
  const layer = useRef<HTMLDivElement>(null);
  const canvas = useCanvas();
  // panning and zooming change only the layer's transform: it is written to the DOM by the
  // subscription below, so a 300-artboard page is not reconciled on every pointer move or wheel
  // (`.design/performance.md`). Zoom-dependent sizes (the artboard strips, handles) read `--z`,
  // which `applyView` keeps current on the DOM nodes instead of through React.
  const tool = useStore((s) => s.tool);
  const page = useStore((s) => s.page);
  const moveDrag = useStore((s) => s.moveDrag);
  const [panning, setPanning] = useState(false);
  const [space, setSpace] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);

  const applyView = () => {
    const v = useStore.getState().view;
    if (layer.current) layer.current.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;
  };

  /** The zoom-dependent DOM values: each artboard's `--z` (its strip, handles) and the selected note's. */
  const applyZoom = (z: number) => {
    const l = layer.current;
    if (!l) return;
    for (const b of l.querySelectorAll<HTMLElement>('.board')) b.style.setProperty('--z', String(z));
    const sel = useStore.getState().selection;
    if (sel?.kind === 'note') l.querySelector<HTMLElement>(`.item[data-item="${CSS.escape(sel.id)}"]`)?.style.setProperty('--z', String(z));
  };

  // promoting the layer while the scale is changing lets the compositor scale its picture instead of
  // re-rasterizing every artboard's iframe each frame; the gesture's end takes it back, so panning
  // (where the hint made the huge layer slower to composite) is unaffected
  const markZooming = () => {
    const l = layer.current;
    if (l) l.style.willChange = 'transform';
  };
  const endGesture = () => {
    const l = layer.current;
    if (l) l.style.willChange = '';
  };

  let lastZoom = useStore.getState().view.zoom;

  // what a gesture frame draws: only the layer transform. The zoom-dependent sizes are updated when
  // the gesture settles: writing them per frame invalidates the style of every artboard and note and
  // costs more than the transform itself on a big page.
  const writeView = (v: { x: number; y: number; zoom: number }) => {
    const l = layer.current;
    if (!l) return;
    l.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;
    if (v.zoom !== lastZoom) {
      lastZoom = v.zoom;
      markZooming();
    }
  };

  useLayoutEffect(() => {
    applyView();
    applyZoom(useStore.getState().view.zoom);
    const stop = watchViewGestures();
    setViewWriter(writeView, endGesture);
    const unsub = useStore.subscribe((s, prev) => {
      if (s.view === prev.view) return;
      // a view written outside a gesture (a fit, a shortcut, the gesture's flush) wins over the live one
      dropLiveView();
      applyView();
      // the sizes the gesture skipped, now that it has settled (a single frame needs no promotion hint)
      applyZoom(s.view.zoom);
      lastZoom = s.view.zoom;
    });
    return () => {
      unsub();
      stop();
      setViewWriter(null);
      dropLiveView();
      endGesture();
    };
  }, []);

  useEffect(() => {
    const el = ref.current!;
    const measure = () => useStore.setState({ viewport: { w: el.clientWidth, h: el.clientHeight } });
    // measured now as well: the canvas mounts once the project has loaded, and its first fit follows at once
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const k = e.deltaMode === 1 ? 16 : 1;
      handleWheel(e.deltaX * k, e.deltaY * k, e.ctrlKey || e.metaKey, e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target as HTMLElement).closest('input,textarea,[contenteditable]')) setSpace(true);
    };
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpace(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    return toCanvas(e.clientX - r.left, e.clientY - r.top);
  };

  const pan = (e: React.PointerEvent, clearOnClick: boolean) => {
    const start = { x: e.clientX, y: e.clientY, view: useStore.getState().view };
    let moved = false;
    setPanning(true);
    document.querySelector('.app')?.classList.add('dragging');
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      liveView({ ...start.view, x: start.view.x + dx, y: start.view.y + dy });
    };
    const up = () => {
      detach();
      flushView();
      setPanning(false);
      document.querySelector('.app')?.classList.remove('dragging');
      if (!moved && clearOnClick) useStore.setState({ selection: null, editingNote: null });
    };
    // a lost pointer or a blurred window stops the pan where it is, without treating it as a click
    const cancel = () => {
      detach();
      flushView();
      setPanning(false);
      document.querySelector('.app')?.classList.remove('dragging');
    };
    const detach = bindWindowDrag({ move, up, cancel, blur: cancel });
  };

  const create = (e: React.PointerEvent) => {
    const p = local(e);
    if (tool === 'note') {
      const id = addNote({ x: Math.round(p.x), y: Math.round(p.y), w: 240, text: '' });
      useStore.setState({ editingNote: id });
      return;
    }
    if (tool === 'text') {
      const id = addNote({ kind: 'title1', x: Math.round(p.x), y: Math.round(p.y - 14), text: '', size: 24, bold: false, maxW: 800 });
      useStore.setState({ editingNote: id });
      return;
    }
    const first: Draft =
      tool === 'draw'
        ? { kind: 'pen', pts: [[p.x, p.y]] }
        : tool === 'line' || tool === 'arrow'
          ? { kind: 'line', tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y }
          : { kind: 'box', tool: tool as 'frame' | 'section' | 'rect' | 'oval', x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    let d = first;
    setDraft(d);
    const move = (ev: PointerEvent) => {
      const q = local(ev);
      if (d.kind === 'pen') d = { kind: 'pen', pts: [...d.pts, [q.x, q.y]] };
      else {
        let { x: x1, y: y1 } = q;
        if (d.kind === 'box' && readModifiers(ev, 'resize').keepRatio) {
          const s = Math.max(Math.abs(x1 - d.x0), Math.abs(y1 - d.y0));
          x1 = d.x0 + Math.sign(x1 - d.x0 || 1) * s;
          y1 = d.y0 + Math.sign(y1 - d.y0 || 1) * s;
        }
        d = { ...d, x1, y1 };
      }
      setDraft(d);
    };
    const up = () => {
      detach();
      setDraft(null);
      finish(d);
    };
    // a cancelled drawing leaves nothing behind
    const cancel = () => {
      detach();
      setDraft(null);
    };
    const detach = bindWindowDrag({ move, up, cancel, blur: cancel });
  };

  const finish = (d: Draft) => {
    const r = (v: number) => Math.round(v);
    if (d.kind === 'pen') {
      if (d.pts.length < 2) return;
      const xs = d.pts.map((p) => p[0]);
      const ys = d.pts.map((p) => p[1]);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      const w = Math.max(1, Math.max(...xs) - x);
      const h = Math.max(1, Math.max(...ys) - y);
      const path = d.pts.map((p, i) => `${i ? 'L' : 'M'}${(p[0] - x).toFixed(1)} ${(p[1] - y).toFixed(1)}`).join(' ');
      addNote({ kind: 'pen', x: r(x), y: r(y), w: r(w), h: r(h), d: path, css: { stroke: '#1d1d1b', 'stroke-width': '3' } });
      useStore.setState({ tool: 'draw' });
      return;
    }
    if (d.kind === 'line') {
      const tiny = Math.hypot(d.x1 - d.x0, d.y1 - d.y0) < 6;
      addNote({
        kind: d.tool,
        x: r(d.x0),
        y: r(d.y0),
        x2: r(tiny ? d.x0 + 160 : d.x1),
        y2: r(tiny ? d.y0 : d.y1),
        css: { stroke: '#1d1d1b', 'stroke-width': '2' },
      });
      return;
    }
    const tiny = Math.abs(d.x1 - d.x0) < 6 && Math.abs(d.y1 - d.y0) < 6;
    const def = d.tool === 'frame' ? [1200, 760] : d.tool === 'section' ? [1600, 1000] : d.tool === 'rect' ? [200, 120] : [120, 120];
    const x = tiny ? d.x0 : Math.min(d.x0, d.x1);
    const y = tiny ? d.y0 : Math.min(d.y0, d.y1);
    const w = tiny ? def[0] : Math.abs(d.x1 - d.x0);
    const h = tiny ? def[1] : Math.abs(d.y1 - d.y0);
    if (d.tool === 'frame') {
      addBoard({ x, y, w: Math.max(80, w), h: Math.max(80, h) });
      useStore.setState({ tool: 'select' });
      return;
    }
    if (d.tool === 'section') {
      // a section is named at once, after the sections already there, and selected (.design/canvas-sections.md)
      let id = '';
      const page = useStore.getState().page || undefined;
      editCanvas((c) => {
        id = uniqueNoteId(c, 'section');
        const n = Object.values(c.notes).filter((x) => x.kind === 'section').length + 1;
        c.notes[id] = { kind: 'section', x: r(x), y: r(y), w: r(Math.max(40, w)), h: r(Math.max(40, h)), name: t('canvas.section.defaultName', { n }), ...(page ? { page } : {}) };
      }, 'section added');
      useStore.setState({ selection: { kind: 'note', id }, tool: 'select' });
      return;
    }
    addNote({
      kind: d.tool,
      x: r(x),
      y: r(y),
      w: r(w),
      h: r(h),
      css: d.tool === 'rect' ? { background: '#d8e4fc', 'border-radius': '6px' } : { background: '#d8e4fc' },
    });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 1 || tool === 'hand' || space) {
      e.preventDefault();
      return pan(e, false);
    }
    if (e.button !== 0) return;
    if (CREATE.has(tool)) {
      e.preventDefault();
      return create(e);
    }
    const onEmpty = e.target === ref.current || (e.target as HTMLElement).classList.contains('layer');
    if (onEmpty) {
      e.preventDefault();
      pan(e, true);
    }
  };

  const startView = useStore.getState().view;
  const z = startView.zoom;
  const cls = ['canvas', tool === 'hand' || space ? 't-hand' : '', panning ? 'panning' : '', tool === 'text' ? 't-text' : '', CREATE.has(tool) && tool !== 'text' ? 't-create' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div ref={ref} className={cls} onPointerDown={onPointerDown} aria-label={t('canvas.surface.label')}>
      <div ref={layer} className="layer" style={{ transform: `translate(${startView.x}px, ${startView.y}px) scale(${startView.zoom})` }}>
        {Object.entries(canvas.notes)
          .filter(([, n]) => n.kind === 'section' && !n.hidden && onPage(canvas, n.page, page))
          .map(([id, n]) => (
            <SectionItem key={id} id={id} note={n} />
          ))}
        {canvas.order
          .filter((f) => canvas.boards[f] && !canvas.boards[f].hidden && onPage(canvas, canvas.boards[f].page, page))
          .map((f) => (
            <BoardView key={f} file={f} entry={canvas.boards[f]} />
          ))}
        {Object.entries(canvas.notes)
          .filter(([, n]) => n.kind !== 'section' && !n.hidden && onPage(canvas, n.page, page))
          .map(([id, n]) => (
            <CanvasItem key={id} id={id} note={n} />
          ))}
        {draft && <DraftOverlay draft={draft} />}
        {moveDrag && (
          <>
            {moveDrag.target &&
              (() => {
                const b = canvas.boards[moveDrag.target];
                if (!b) return null;
                const title = b.title || moveDrag.target.replace(/\.dc\.html$/, '');
                return (
                  <div
                    className={`board-drop${moveDrag.targetLocked ? ' locked' : ''}`}
                    style={{ left: b.x, top: b.y, width: b.w, height: b.h, borderWidth: 2 / z }}
                    data-drop-board={moveDrag.target}
                  >
                    <span
                      className="drop-label"
                      style={{ transform: `scale(${1 / z})`, transformOrigin: '0 100%' }}
                    >
                      {moveDrag.targetLocked ? t('canvas.move.lockedTarget', { title }) : moveDrag.duplicate ? t('canvas.move.copyTo', { title }) : t('canvas.move.moveTo', { title })}
                    </span>
                  </div>
                );
              })()}
            <div
              className="drag-shadow"
              style={{ left: moveDrag.place.x, top: moveDrag.place.y, width: moveDrag.rect.w, height: moveDrag.rect.h, borderWidth: 1.5 / z }}
            />
          </>
        )}

      </div>
    </div>
  );
}

/** The shape being drawn. It is the only part of the canvas that subscribes to zoom, and only while it exists. */
function DraftOverlay({ draft }: { draft: Draft }) {
  const z = useStore((s) => s.view.zoom);
  if (draft.kind === 'box')
    return (
      <div
        className="rubber"
        style={{
          left: Math.min(draft.x0, draft.x1),
          top: Math.min(draft.y0, draft.y1),
          width: Math.abs(draft.x1 - draft.x0),
          height: Math.abs(draft.y1 - draft.y0),
          borderWidth: 1 / z,
          borderRadius: draft.tool === 'oval' ? '50%' : 0,
        }}
      />
    );
  return (
    <svg style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }} width="1" height="1">
      {draft.kind === 'line' ? (
        <line x1={draft.x0} y1={draft.y0} x2={draft.x1} y2={draft.y1} style={{ stroke: 'var(--accent)' }} strokeWidth={2 / z} />
      ) : (
        <polyline points={draft.pts.map((p) => p.join(',')).join(' ')} fill="none" style={{ stroke: 'var(--ink)' }} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}
