import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SECTION_MAX, SECTION_MIN, lockAxis, moveSection, readModifiers, sectionMembers, type NoteEntry } from '@dc/core';
import { canvasOf, useStore } from '../../store';
import { editCanvas } from '../../editEngine';
import { updateNote } from '../../actions';
import { bindWindowDrag } from '../windowDrag';
import { InlineRename } from '../InlineRename';

type Handle = 'nw' | 'ne' | 'sw' | 'se';
const HANDLES: Handle[] = ['nw', 'ne', 'sw', 'se'];

/**
 * A section: a named area drawn behind the artboards it holds (.design/canvas-sections.md). Its name is
 * the handle: pressing it selects the section, dragging it moves the section and everything unlocked in
 * it as one undo step, double-clicking renames it. The area itself lets the pointer through, so a drag
 * on empty ground inside a section still pans the canvas, as everywhere else.
 */
export const SectionItem = memo(function SectionItem({ id, note }: { id: string; note: NoteEntry }) {
  const { t } = useTranslation();
  const selected = useStore((s) => s.selection?.kind === 'note' && s.selection.id === id);
  const mode = useStore((s) => s.mode);
  const tool = useStore((s) => s.tool);
  const [live, setLive] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  if (typeof note.x !== 'number' || typeof note.y !== 'number') return null;

  const box = live ?? { x: note.x, y: note.y, w: note.w ?? SECTION_MIN, h: note.h ?? SECTION_MIN };
  const name = note.name?.trim() || t('canvas.section.untitled');
  const fill = note.color && note.color !== 'default' ? note.color : 'gray';

  const drag = (e: React.PointerEvent, handle: Handle | 'move') => {
    if (e.button !== 0 || mode === 'play' || tool !== 'select') return;
    e.stopPropagation();
    e.preventDefault();
    useStore.setState({ selection: { kind: 'note', id }, editingNote: null });
    if (note.locked || renaming) return;
    const zoom = useStore.getState().view.zoom;
    const sx = e.clientX;
    const sy = e.clientY;
    const base = { x: note.x, y: note.y, w: note.w ?? SECTION_MIN, h: note.h ?? SECTION_MIN };
    // what moves with it is decided once, where it stood when the drag began
    const members = handle === 'move' ? sectionMembers(canvasOf(useStore.getState()), id) : { boards: [], notes: [] };
    const nodes = [
      ...members.boards.map((f) => document.querySelector<HTMLElement>(`[data-board="${CSS.escape(f)}"]`)),
      ...members.notes.map((n) => document.querySelector<HTMLElement>(`[data-item="${CSS.escape(n)}"]`)),
    ].filter((n): n is HTMLElement => !!n);
    let cur = base;
    let moved = false;
    let raf = 0;
    let pending: PointerEvent | null = null;
    document.querySelector('.app')?.classList.add('dragging');

    const apply = (ev: PointerEvent) => {
      const rawDx = Math.round((ev.clientX - sx) / zoom);
      const rawDy = Math.round((ev.clientY - sy) / zoom);
      if (!moved && Math.abs(rawDx) + Math.abs(rawDy) < 2) return;
      moved = true;
      if (handle === 'move') {
        const { dx, dy } = lockAxis(rawDx, rawDy, readModifiers(ev, 'move').axisLock);
        cur = { ...base, x: base.x + dx, y: base.y + dy };
        // the held artboards and items follow on screen; the index is written once, on release
        for (const n of nodes) n.style.translate = `${dx}px ${dy}px`;
      } else {
        const mods = readModifiers(ev, 'resize');
        const clamp = (v: number) => Math.min(SECTION_MAX, Math.max(SECTION_MIN, v));
        let { x, y, w, h } = base;
        if (handle.includes('e')) w = clamp(base.w + rawDx);
        if (handle.includes('s')) h = clamp(base.h + rawDy);
        if (handle.includes('w')) w = clamp(base.w - rawDx);
        if (handle.includes('n')) h = clamp(base.h - rawDy);
        if (mods.keepRatio) {
          const k = Math.max(w / base.w, h / base.h);
          w = clamp(Math.round(base.w * k));
          h = clamp(Math.round(base.h * k));
        }
        if (mods.fromCenter) {
          x = Math.round(base.x + (base.w - w) / 2);
          y = Math.round(base.y + (base.h - h) / 2);
        } else {
          if (handle.includes('w')) x = base.x + base.w - w;
          if (handle.includes('n')) y = base.y + base.h - h;
        }
        cur = { x, y, w, h };
      }
      setLive(cur);
    };
    const move = (ev: PointerEvent) => {
      pending = ev;
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          const p = pending;
          pending = null;
          if (p) apply(p);
        });
    };
    const finish = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      detach();
      window.removeEventListener('keydown', key);
      document.querySelector('.app')?.classList.remove('dragging');
      for (const n of nodes) n.style.translate = '';
      setLive(null);
    };
    const up = (ev: PointerEvent) => {
      if (pending) apply(pending);
      finish();
      if (!moved) return;
      if (handle === 'move') {
        const { dx, dy } = { dx: cur.x - base.x, dy: cur.y - base.y };
        editCanvas((c) => moveSection(c, id, dx, dy, members), `section ${id} moved`);
      } else {
        editCanvas((c) => {
          if (c.notes[id]) Object.assign(c.notes[id], cur);
        }, `section ${id} resized`);
      }
      void ev;
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      moved = false;
      finish();
    };
    window.addEventListener('keydown', key);
    const detach = bindWindowDrag({ move, up, cancel: finish, blur: finish });
  };

  const z = useStore.getState().view.zoom;
  return (
    <div
      className={`item section${selected ? ' selected' : ''}${note.locked ? ' locked' : ''}`}
      data-item={id}
      data-fill={fill}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, ['--z' as string]: String(z) }}
      role="group"
      aria-label={t('canvas.section.label', { name })}
    >
      <div className="section-name" style={{ transform: 'scale(calc(1 / var(--z, 1)))' }}>
        {renaming ? (
          <InlineRename allowEmpty value={note.name ?? ''} label={t('canvas.section.nameLabel')} onCommit={(v) => updateNote(id, { name: v.trim() || undefined }, 'renamed')} onDone={() => setRenaming(false)} />
        ) : (
          <span
            className="t"
            title={t('canvas.section.hint')}
            onPointerDown={(e) => drag(e, 'move')}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (mode === 'edit' && !note.locked) setRenaming(true);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (mode === 'edit') useStore.setState({ selection: { kind: 'note', id }, editingNote: null, menu: { x: e.clientX, y: e.clientY } });
            }}
          >
            {name}
          </span>
        )}
      </div>
      {selected && <div className="sel" />}
      {selected && !note.locked && mode === 'edit' &&
        HANDLES.map((h) => (
          <div
            key={h}
            className="handle"
            style={{
              left: h.includes('w') ? 'calc(-4px / var(--z, 1))' : undefined,
              right: h.includes('e') ? 'calc(-4px / var(--z, 1))' : undefined,
              top: h.includes('n') ? 'calc(-4px / var(--z, 1))' : undefined,
              bottom: h.includes('s') ? 'calc(-4px / var(--z, 1))' : undefined,
              width: 'calc(8px / var(--z, 1))',
              height: 'calc(8px / var(--z, 1))',
              borderWidth: 'calc(1.5px / var(--z, 1))',
              cursor: h === 'nw' || h === 'se' ? 'nwse-resize' : 'nesw-resize',
            }}
            onPointerDown={(e) => drag(e, h)}
          />
        ))}
    </div>
  );
});
