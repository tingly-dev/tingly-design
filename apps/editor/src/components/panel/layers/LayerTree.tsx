import type React from 'react';
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { HIDE_ATTR, LOCK_ATTR, attr, elementSource, isRepeated, layerTree, pathTo, roleOf, rootElement, slideFile, type DcDoc, type Layer, type NoteEntry, type Where } from '@dc/core';
import { canvasOf, display, parsed, selKey, toast, useCanvas, useStore, type Sel } from '../../../store';
import { editElement, newUndoGroup } from '../../../editEngine';
import { focusBoard, onPage } from '../../canvas/view';
import { updateBoard, updateNote } from '../../../actions';
import { allFlagged, keyOf, selectionOf, setFlags, soloPlan } from '../../../layerFlags';
import { setSelection } from '../../../selection';
import { moveRowsToBoard } from '../../../canvasMove';
import { t as tr } from '../../../i18n';
import { Chevron, Close, Eye, EyeOff, Lock, RoleIcon, Unlock } from '../../icons';

/** A layer's role (core's names) → its key under `panel.role`. */
const ROLE_KEY = {
  Column: 'column',
  Row: 'row',
  Grid: 'grid',
  Text: 'text',
  Image: 'image',
  Vector: 'vector',
  Button: 'button',
  Input: 'input',
  Link: 'link',
  'Repeating group': 'repeatingGroup',
  Condition: 'condition',
  Component: 'component',
  Group: 'group',
  Shape: 'shape',
  Embed: 'embed',
  Artboard: 'artboard',
  Icon: 'icon',
  Connector: 'connector',
  Table: 'table',
  Notes: 'notes',
  Slide: 'slide',
  Scene: 'scene',
} as const;

export function roleName(t: TFunction, role: string): string {
  const key = ROLE_KEY[role as keyof typeof ROLE_KEY];
  return key ? t(`panel.role.${key}`) : role;
}

export function itemName(t: TFunction, n: NoteEntry): string {
  switch (n.kind) {
    case 'title1':
      return t('panel.item.title');
    case 'rect':
      return t('panel.item.rect');
    case 'oval':
      return t('panel.item.oval');
    case 'line':
      return t('panel.item.line');
    case 'arrow':
      return t('panel.item.arrow');
    case 'pen':
      return t('panel.item.pen');
    case 'image':
      return t('panel.item.image');
    default:
      return t('panel.item.note');
  }
}
const ITEM_ICON: Record<string, string> = {
  title1: 'Title',
  rect: 'Rectangle',
  oval: 'Oval',
  line: 'Line',
  arrow: 'Arrow',
  pen: 'Drawing',
  image: 'Image',
};

function firstLine(t?: string): string {
  const s = (t ?? '').trim().split('\n')[0] ?? '';
  return s.length > 28 ? s.slice(0, 27) + '…' : s;
}

/** The icon a layer role wears in the tree. */
const iconOf = (role: string) => (role === 'Slide' ? 'Artboard' : role === 'Notes' ? 'Note' : role === 'Connector' ? 'Arrow' : role);

/**
 * One tree for every kind: the same row (chevron, icon, name, “label”, hide
 * and lock) whether the thing is an artboard, a canvas item, a slide's element
 * or a scene's element. What differs per kind is only where the rows come from:
 * `CanvasLayers` (items, artboards, their elements), `ElementLayers` (one
 * slide's or scene's elements). Hide and lock are written into the files, as
 * `data-hide` / `data-lock` on an element and `hidden` / `locked` on an item or
 * artboard in canvas.json, so Claude Code and a hand edit see them too.
 */

/** One switch: its own state, whether an outer layer already sets it, and how to flip it. */
interface Flag {
  on: boolean;
  inherited: boolean;
  set: (on: boolean) => void;
  /** hide only: Alt-click keeps just this one of its siblings shown */
  solo?: () => void;
}
interface Switches {
  hide: Flag;
  lock: Flag;
}

/** The rows ticked together (Shift or ⌘/Ctrl-click): a switch on one of them flips all of them. */
const Marks = createContext<Set<string>>(new Set());

function Switch({ kind, flag, rowKey }: { kind: 'hide' | 'lock'; flag: Flag; rowKey: string }) {
  const { t } = useTranslation();
  const marked = useContext(Marks);
  const on = flag.on || flag.inherited;
  const label = flag.inherited && !flag.on ? t(`panel.layers.${kind}Inherited`) : on ? t(`panel.layers.${kind === 'hide' ? 'show' : 'unlock'}`) : t(`panel.layers.${kind}`);
  const Icon = kind === 'hide' ? (on ? EyeOff : Eye) : on ? Lock : Unlock;
  const title = kind === 'hide' && flag.solo && !on ? `${label} · ${t('panel.layers.soloHint')}` : label;
  const click = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (marked.size > 1 && marked.has(rowKey)) return setFlags([...marked].map((k) => [k, !flag.on]), kind);
    if (e.altKey && kind === 'hide' && flag.solo) return flag.solo();
    flag.set(!flag.on);
  };
  return (
    <button
      className={`sw${flag.inherited && !flag.on ? ' inh' : ''}`}
      aria-label={label}
      title={title}
      aria-pressed={on}
      disabled={flag.inherited && !flag.on}
      onClick={click}
    >
      <Icon />
    </button>
  );
}

interface RowProps {
  dataKey: string;
  depth: number;
  role: string;
  name: string;
  label?: string;
  selected: boolean;
  /** undefined: nothing inside; otherwise whether the children show */
  open?: boolean;
  /** the row can't be collapsed (a slide's own root) */
  pinned?: boolean;
  onToggle?: () => void;
  onSelect: () => void;
  onOpen?: () => void;
  onHover?: (on: boolean) => void;
  /** a count or when it shows, right-aligned */
  tail?: string;
  tailClass?: 'rc' | 'rt';
  className?: string;
  switches?: Switches;
}

function LayerRow(p: RowProps) {
  const { t } = useTranslation();
  const off = !!(p.switches?.hide.on || p.switches?.hide.inherited);
  const tree = useContext(TreeActions);
  const marked = useContext(Marks).has(p.dataKey);
  return (
    <div
      className={['lr', p.className, off ? 'off' : '', marked ? 'marked' : ''].filter(Boolean).join(' ')}
      role="treeitem"
      aria-selected={p.selected || marked}
      aria-expanded={p.open}
      data-key={p.dataKey}
      style={{ paddingLeft: 6 + p.depth * 14 }}
      onPointerDown={(e) => tree.down(p.dataKey, e)}
      onClick={(e) => {
        if (tree.wasDrag()) return;
        if (tree.mark(p.dataKey, e)) return;
        p.onSelect();
      }}
      onDoubleClick={p.onOpen}
      onMouseEnter={p.onHover && (() => p.onHover!(true))}
      onMouseLeave={p.onHover && (() => p.onHover!(false))}
    >
      {p.open !== undefined && !p.pinned ? (
        <button className="tw" aria-label={p.open ? t('panel.layers.collapse') : t('panel.layers.expand')} onClick={(e) => (e.stopPropagation(), p.onToggle?.())}>
          <Chevron open={p.open} />
        </button>
      ) : (
        <span className="tw" />
      )}
      <span className="ri">
        <RoleIcon role={iconOf(p.role)} />
      </span>
      <span className="rn" style={p.depth === 0 ? { overflow: 'hidden', textOverflow: 'ellipsis' } : undefined}>
        {p.name}
      </span>
      {p.label && <span className="rl">“{p.label}”</span>}
      {p.tail && <span className={p.tailClass ?? 'rt'}>{p.tail}</span>}
      {p.switches && (
        <span className="sws">
          <Switch kind="hide" flag={p.switches.hide} rowKey={p.dataKey} />
          <Switch kind="lock" flag={p.switches.lock} rowKey={p.dataKey} />
        </span>
      )}
    </div>
  );
}

/** Which rows are open, expanded down to the selection and scrolled into view when it changes. */
function useTreeState() {
  const sel = useStore((s) => s.selection);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [marked, setMarked] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const keep = (m: Set<string>) => setMarked(m.size > 1 ? m : new Set());
  /** The tree's ticked rows drive the one selection the stage draws: a range or a toggled set. */
  const selectKeys = (keys: string[], primary: string) => {
    const sels = keys.map((k) => selectionOf(k)).filter((x): x is Sel => !!x);
    const p = selectionOf(primary);
    setSelection(sels, p);
    useStore.setState({ editingNote: null });
  };
  /** Shift-click ticks the rows from the last one clicked to this one; ⌘/Ctrl-click adds or drops one. True when the click was one of those. */
  const mark = (key: string, e: React.MouseEvent): boolean => {
    const cur = keyOf(useStore.getState().selection);
    if (e.shiftKey) {
      const keys = [...(box.current?.querySelectorAll<HTMLElement>('.lr[data-key]') ?? [])].map((r) => r.dataset.key!);
      const a = keys.indexOf(anchor.current ?? cur ?? key);
      const b = keys.indexOf(key);
      if (a < 0 || b < 0) return false;
      const range = keys.slice(Math.min(a, b), Math.max(a, b) + 1);
      keep(new Set(range));
      // the tree and the stage share one selection (`.design/multi-select.md`)
      selectKeys(range, key);
      return true;
    }
    if (e.metaKey || e.ctrlKey) {
      const m = new Set(marked.size ? marked : cur ? [cur] : []);
      if (m.has(key)) m.delete(key);
      else m.add(key);
      anchor.current = key;
      keep(m);
      const last = m.has(key) ? key : [...m].at(-1);
      if (last) selectKeys([...m], last);
      return true;
    }
    anchor.current = key;
    setMarked(new Set());
    return false;
  };
  const toggle = (k: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  // ------------------------------------------------------------ dragging rows between layers and artboards
  // The drop line and the tag are painted straight on the DOM: a 500-row tree must not re-render on every pointer move.
  const dropRow = useRef<HTMLElement | null>(null);
  const tagEl = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{
    keys: string[];
    start: { x: number; y: number };
    active: boolean;
    /** what makes this drag refuse, said once it has really started */
    blocked: boolean;
    drop: DropTarget | null;
    expandKey: string | null;
    expandTimer: ReturnType<typeof setTimeout> | null;
    onMove: (ev: PointerEvent) => void;
    onUp: () => void;
    onKey: (ev: KeyboardEvent) => void;
    onBlur: () => void;
  } | null>(null);
  /** A click that ends a drag is the drag's, not a selection. */
  const justDragged = useRef(false);
  const wasDrag = () => justDragged.current;

  const rowOrder = () => [...(box.current?.querySelectorAll<HTMLElement>('.lr[data-key]') ?? [])].map((r) => r.dataset.key!);

  /** Paint the insert line / container highlight on the row under the pointer, without a React render. */
  const paintDrop = (next: DropTarget | null) => {
    dropRow.current?.classList.remove('drop-before', 'drop-after', 'drop-into');
    dropRow.current = null;
    if (!next) return;
    const row = box.current?.querySelector<HTMLElement>(`.lr[data-key="${CSS.escape(next.key)}"]`) ?? null;
    if (!row) return;
    row.classList.add(`drop-${next.where}`);
    dropRow.current = row;
  };

  const moveTag = (x: number, y: number, count: number) => {
    if (!tagEl.current) {
      const el = document.createElement('div');
      el.className = 'drag-tag';
      document.body.appendChild(el);
      tagEl.current = el;
    }
    tagEl.current.textContent = tr('canvas.move.drag', { count });
    tagEl.current.style.left = `${x + 14}px`;
    tagEl.current.style.top = `${y + 14}px`;
  };

  const clearDragVisuals = () => {
    paintDrop(null);
    tagEl.current?.remove();
    tagEl.current = null;
  };

  // one parse of each artboard per drag: resolving a drop on a 500-row tree must not re-parse it on every move
  const docCache = useRef(new Map<string, DcDoc | null>());
  const docOf = (file: string): DcDoc | null => {
    const cache = docCache.current;
    if (!cache.has(file)) {
      const src = display(useStore.getState(), file);
      cache.set(file, src ? parsed(src) : null);
    }
    return cache.get(file) ?? null;
  };
  const lockedAt = (file: string, doc: DcDoc, tid: number): boolean => {
    if (canvasOf(useStore.getState()).boards[file]?.locked) return true;
    let el: DcDoc['elements'][number] | null = doc.elements[tid];
    while (el) {
      if (attr(el, LOCK_ATTR) !== undefined) return true;
      el = el.parent;
    }
    return false;
  };

  /** The rows this drag would move: the ticked set when the pressed row is in it, otherwise just that one. */
  const dragSource = (key: string): string[] => {
    const base = marked.size && marked.has(key) ? new Set(marked) : new Set([key]);
    return rowOrder().filter((k) => base.has(k));
  };

  const startDrag = (key: string, e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button,input')) return;
    const keys = dragSource(key).filter((k) => selectionOf(k)?.kind === 'el');
    if (!keys.length) return; // a note or an artboard row is not an element to move
    // no native text selection or drag from the row under the pointer
    e.preventDefault();
    docCache.current.clear();
    const blocked = keys.some((k) => {
      const x = selectionOf(k);
      if (x?.kind !== 'el') return true;
      const doc = docOf(x.file);
      if (!doc?.elements[x.tid]?.parent) return true; // the artboard / slide root itself
      return lockedAt(x.file, doc, x.tid) || isRepeated(doc, x.tid);
    });
    const move = (ev: PointerEvent) => moveDrag(ev);
    const up = () => endDrag();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') cancelDrag();
    };
    const onBlur = () => cancelDrag();
    drag.current = { keys, start: { x: e.clientX, y: e.clientY }, active: false, blocked, drop: null, expandKey: null, expandTimer: null, onMove: move, onUp: up, onKey, onBlur };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
  };

  /** What dropping on this row would do, or null when it refuses. */
  const resolveDrop = (row: HTMLElement, clientY: number): DropTarget | null => {
    const d = drag.current;
    if (!d) return null;
    const key = row.dataset.key;
    if (!key) return null;
    const target = selectionOf(key);
    if (!target || target.kind === 'note') return null;
    const s = useStore.getState();
    const c = canvasOf(s);
    if (target.kind === 'board') {
      const b = c.boards[target.file];
      if (!b || b.hidden || b.locked) return null;
      const doc = docOf(target.file);
      const root = doc ? rootElement(doc) : undefined;
      if (!root) return null;
      return { key, where: 'into' };
    }
    const doc = docOf(target.file);
    const el = doc?.elements[target.tid];
    if (!doc || !el) return null;
    if (c.boards[target.file]?.locked) return null;
    if (isRepeated(doc, target.tid)) return null;
    if (lockedAt(target.file, doc, target.tid)) return null;
    // dropping on the row being dragged, or inside it, does nothing
    for (const k of d.keys) {
      const from = selectionOf(k);
      if (from?.kind !== 'el') continue;
      if (from.file === target.file && (from.tid === target.tid || pathTo(doc, target.tid).includes(from.tid))) return null;
    }
    const r = row.getBoundingClientRect();
    const rel = (clientY - r.top) / Math.max(1, r.height);
    let where: DropTarget['where'] = rel < 1 / 3 ? 'before' : rel > 2 / 3 ? 'after' : 'into';
    if (where === 'into' && !containerOf(target.file, target.tid)) where = rel < 0.5 ? 'before' : 'after';
    return { key, where };
  };

  const containerOf = (file: string, tid: number): boolean => {
    const el = docOf(file)?.elements[tid];
    if (!el) return false;
    return ['Group', 'Row', 'Column', 'Grid', 'Condition', 'Repeating group', 'Table', 'Component'].includes(roleOf(el));
  };

  const moveDrag = (ev: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.active) {
      if (Math.hypot(ev.clientX - d.start.x, ev.clientY - d.start.y) < 4) return;
      d.active = true;
      if (d.blocked) {
        toast(tr('canvas.move.blocked'));
        endDrag();
        return;
      }
    }
    justDragged.current = true;
    moveTag(ev.clientX, ev.clientY, d.keys.length);
    const row = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('.lr[data-key]');
    const next = row ? resolveDrop(row, ev.clientY) : null;
    if (next?.key !== d.drop?.key || next?.where !== d.drop?.where) d.drop = next;
    paintDrop(next);
    // a render caused by this drag (selection, hover) would rewrite the row's class: paint once more after it
    requestAnimationFrame(() => paintDrop(drag.current?.drop ?? null));
    // a collapsed row being hovered opens, so what is inside can be a target too
    const expandable = row && row.getAttribute('aria-expanded') === 'false' ? row.dataset.key! : null;
    if (expandable !== d.expandKey) {
      if (d.expandTimer) clearTimeout(d.expandTimer);
      d.expandKey = expandable;
      d.expandTimer = expandable ? setTimeout(() => toggle(expandable), 600) : null;
    }
  };

  const finishDrag = (): typeof drag.current => {
    const d = drag.current;
    drag.current = null;
    if (d) {
      window.removeEventListener('pointermove', d.onMove);
      window.removeEventListener('pointerup', d.onUp);
      window.removeEventListener('pointercancel', d.onUp);
      window.removeEventListener('keydown', d.onKey, true);
      window.removeEventListener('blur', d.onBlur);
      if (d.expandTimer) clearTimeout(d.expandTimer);
    }
    clearDragVisuals();
    return d;
  };

  const cancelDrag = () => {
    const d = finishDrag();
    if (d?.active) setTimeout(() => (justDragged.current = false), 0);
  };

  const endDrag = () => {
    const d = finishDrag();
    if (!d?.active) {
      justDragged.current = false;
      return;
    }
    // the click that follows the pointerup belongs to the drag
    setTimeout(() => (justDragged.current = false), 0);
    if (d.drop) void applyDrop(d.keys, d.drop);
  };

  const applyDrop = async (keys: string[], target: DropTarget) => {
    const s = useStore.getState();
    const dest = selectionOf(target.key);
    if (!dest || dest.kind === 'note') return;
    const group = newUndoGroup();
    const byFile = new Map<string, number[]>();
    for (const k of keys) {
      const x = selectionOf(k);
      if (x?.kind === 'el') byFile.set(x.file, [...(byFile.get(x.file) ?? []), x.tid]);
    }
    if (!byFile.size) return;
    const destFile = dest.file;
    let destTid: number | null;
    let where: Where;
    if (dest.kind === 'board') {
      const src = display(s, destFile);
      const root = src ? rootElement(parsed(src)) : undefined;
      if (!root) return;
      destTid = root.tid;
      where = 'last';
    } else {
      destTid = dest.tid;
      where = target.where === 'into' ? 'last' : target.where;
    }
    // the source text of each moved element, to find it again once same-file tids shift
    const before = new Map<string, { slice: string | null; tid: number }[]>();
    for (const [file, tids] of byFile) {
      const src = display(s, file);
      const doc = src ? parsed(src) : null;
      before.set(file, tids.map((tid) => ({ slice: doc ? elementSource(doc, tid) : null, tid })));
    }
    let selection: { file: string; tid: number } | null = null;
    for (const [file, tids] of [...byFile].sort((a, b) => Number(a[0] === destFile) - Number(b[0] === destFile))) {
      if (file === destFile) {
        // within one artboard: the existing moveTo, all in one edit
        const ordered = where === 'after' ? [...tids].reverse() : tids;
        if (editElement(file, ordered.map((tid) => ({ kind: 'moveTo' as const, tid, target: destTid!, where })), 'human', group) && !selection) {
          const src = display(useStore.getState(), file);
          const doc = src ? parsed(src) : null;
          const first = before.get(file)?.[0]?.slice;
          const found = doc && first ? doc.elements.find((e) => src!.slice(e.range.start, e.range.end) === first)?.tid : undefined;
          if (found !== undefined) selection = { file, tid: found };
        }
      } else {
        const added = moveRowsToBoard(file, tids, destFile, destTid!, where, group);
        if (added.length && !selection) selection = { file: destFile, tid: added[0] };
      }
    }
    docCache.current.clear();
    if (selection) useStore.setState({ selection: { kind: 'el', ...selection }, editingNote: null });
  };

  // the tree's ticked rows are the one selection the stage draws (`.design/multi-select.md`): a multi-selection
  // made on the stage marks its rows here, and a stage click that collapses it unmarks them
  const selectedKeys = useStore((s) => s.selected.map(selKey).join('|'));
  useEffect(() => {
    const keys = selectedKeys ? selectedKeys.split('|') : [];
    setMarked(new Set(keys.length > 1 ? keys : []));
  }, [selectedKeys]);

  useEffect(() => {
    const here = keyOf(sel);
    setMarked((m) => (m.size && (!here || !m.has(here)) ? new Set() : m));
    if (!sel) return;
    const keys: string[] = [];
    if (sel.kind === 'el') {
      const src = display(useStore.getState(), sel.file);
      if (src) {
        keys.push(sel.file);
        const path = pathTo(parsed(src), sel.tid);
        for (const tid of path.slice(0, -1)) keys.push(`${sel.file}#${tid}`);
      }
    }
    if (keys.length) setOpen((o) => new Set([...o, ...keys]));
    requestAnimationFrame(() => {
      const key = sel.kind === 'el' ? `${sel.file}#${sel.tid}` : sel.kind === 'board' ? sel.file : `note:${sel.id}`;
      box.current?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
    });
  }, [sel]);
  return { box, open, toggle, marked, setMarked, mark, down: startDrag, wasDrag, dragging: () => !!drag.current?.active };
}

interface TreeActions {
  mark: (key: string, e: React.MouseEvent) => boolean;
  down: (key: string, e: React.PointerEvent) => void;
  wasDrag: () => boolean;
  /** a row drag is under way: hover outlines stay quiet while it is */
  dragging: () => boolean;
}
const TreeActions = createContext<TreeActions>({ mark: () => false, down: () => {}, wasDrag: () => false, dragging: () => false });

/** The row being dropped on and where the dragged rows would land. */
interface DropTarget {
  key: string;
  where: 'before' | 'after' | 'into';
}

/** What an outer layer already decided for everything inside it. */
interface Above {
  hidden: boolean;
  locked: boolean;
}

const setAttrSwitch = (file: string, tid: number, name: string, on: boolean) => editElement(file, [{ kind: 'attr', tid, name, value: on ? '' : null }]);

function ElementRows({
  file,
  layers,
  depth,
  open,
  toggle,
  above,
  away,
}: {
  file: string;
  layers: Layer[];
  depth: number;
  open: Set<string>;
  toggle: (k: string) => void;
  above: Above;
  /** motion: elements not on screen at the playhead, with when they are */
  away?: Map<number, string>;
}) {
  const { t } = useTranslation();
  const tree = useContext(TreeActions);
  const motion = useStore((s) => s.kind === 'motion');
  const sel = useStore((s) => (s.selection?.kind === 'el' && s.selection.file === file ? s.selection.tid : null));
  const counts = useStore((s) => s.counts[file]) ?? {};
  const siblings = layers.filter((l) => !(l.role === 'Slide' && depth === 0)).map((l) => ({ key: `${file}#${l.tid}`, hidden: l.hidden }));
  return (
    <>
      {layers.map((l) => {
        const key = `${file}#${l.tid}`;
        const top = l.role === 'Slide' && depth === 0; // a slide's or scene's own root: no switches
        const isOpen = top || open.has(key);
        const rep = l.role === 'Repeating group';
        const count = rep ? (l.children[0] ? (counts[l.children[0].tid] ?? 0) : 0) : 0;
        const gone = away?.get(l.tid);
        const hiddenHere = above.hidden || l.hidden;
        const lockedHere = above.locked || l.locked;
        return (
          <div key={l.tid}>
            <LayerRow
              dataKey={key}
              depth={depth}
              role={l.role}
              name={top && motion ? t('panel.role.scene') : roleName(t, l.role)}
              label={l.label}
              selected={sel === l.tid}
              open={l.children.length ? isOpen : undefined}
              pinned={top}
              onToggle={() => toggle(key)}
              onSelect={() => useStore.setState({ selection: { kind: 'el', file, tid: l.tid }, editingNote: null })}
              onHover={(on) => !tree.dragging() && useStore.setState({ layerHover: on ? { file, tid: l.tid } : null })}
              className={[l.repeated || rep ? 'rep' : '', gone ? 'away' : ''].filter(Boolean).join(' ')}
              tail={rep ? t('panel.layers.count', { count }) : gone}
              tailClass={rep ? 'rc' : 'rt'}
              switches={
                top
                  ? undefined
                  : {
                      hide: { on: l.hidden, inherited: above.hidden, set: (on) => setAttrSwitch(file, l.tid, HIDE_ATTR, on), solo: () => setFlags(soloPlan(siblings, key), 'hide') },
                      lock: { on: l.locked, inherited: above.locked, set: (on) => setAttrSwitch(file, l.tid, LOCK_ATTR, on) },
                    }
              }
            />
            {isOpen && l.children.length > 0 && (
              <ElementRows file={file} layers={l.children} depth={depth + 1} open={open} toggle={toggle} above={{ hidden: hiddenHere, locked: lockedHere }} away={away} />
            )}
          </div>
        );
      })}
    </>
  );
}

function BoardRow({ file, title, open, toggle, solo }: { file: string; title: string; open: Set<string>; toggle: (k: string) => void; solo: () => void }) {
  const source = useStore((s) => display(s, file));
  const entry = useCanvas().boards[file];
  const sel = useStore((s) => s.selection?.kind === 'board' && s.selection.file === file);
  const layers = useMemo(() => (source ? layerTree(parsed(source)) : []), [source]);
  const isOpen = open.has(file);
  // the root element is the artboard itself: show its children directly
  const root = layers.find((l) => l.tag !== 'helmet');
  const kids = root ? (root.children.length ? root.children : [root]) : [];
  const hidden = !!entry?.hidden;
  const locked = !!entry?.locked;
  return (
    <div>
      <LayerRow
        dataKey={file}
        depth={0}
        role="Artboard"
        name={title}
        selected={sel}
        open={kids.length ? isOpen : undefined}
        onToggle={() => toggle(file)}
        onSelect={() => useStore.setState({ selection: { kind: 'board', file }, editingNote: null })}
        onOpen={() => focusBoard(file)}
        switches={{
          hide: { on: hidden, inherited: false, set: (on) => updateBoard(file, { hidden: on }, on ? 'hidden' : 'shown'), solo },
          lock: { on: locked, inherited: false, set: (on) => updateBoard(file, { locked: on }, on ? 'locked' : 'unlocked') },
        }}
      />
      {isOpen && <ElementRows file={file} layers={kids} depth={1} open={open} toggle={toggle} above={{ hidden, locked }} />}
    </div>
  );
}

/** The tree's scroll box, with what several ticked rows offer under it. */
function LayersBox({ tree, children }: { tree: ReturnType<typeof useTreeState>; children: React.ReactNode }) {
  const { t } = useTranslation();
  const keys = [...tree.marked];
  const allHidden = useStore((s) => allFlagged(s, keys, 'hide'));
  const allLocked = useStore((s) => allFlagged(s, keys, 'lock'));
  const actions = useMemo(() => ({ mark: tree.mark, down: tree.down, wasDrag: tree.wasDrag, dragging: tree.dragging }), [tree.mark, tree.down, tree.wasDrag, tree.dragging]);
  return (
    <Marks.Provider value={tree.marked}>
      <TreeActions.Provider value={actions}>
        <div className="layers" ref={tree.box} role="tree" aria-multiselectable="true" aria-label={t('panel.layers.label')}>
          {children}
        </div>
        {keys.length > 1 && (
          <div className="marks" title={t('panel.layers.markHint')}>
            <span>{t('panel.layers.marked', { count: keys.length })}</span>
            <button className="btn sm ghost" onClick={() => setFlags(keys.map((k) => [k, !allHidden]), 'hide')}>
              {allHidden ? <Eye /> : <EyeOff />}
              {allHidden ? t('panel.layers.show') : t('panel.layers.hide')}
            </button>
            <button className="btn sm ghost" onClick={() => setFlags(keys.map((k) => [k, !allLocked]), 'lock')}>
              {allLocked ? <Unlock /> : <Lock />}
              {allLocked ? t('panel.layers.unlock') : t('panel.layers.lock')}
            </button>
            <button className="ib sm" aria-label={t('panel.layers.clearMarks')} title={t('panel.layers.clearMarks')} onClick={() => tree.setMarked(new Set())}>
              <Close />
            </button>
          </div>
        )}
      </TreeActions.Provider>
    </Marks.Provider>
  );
}

/** Canvas: items, then artboards and the elements inside them; follows the selection. */
function CanvasLayers() {
  const { t } = useTranslation();
  const canvas = useCanvas();
  const page = useStore((s) => s.page);
  const sel = useStore((s) => s.selection);
  const tree = useTreeState();
  const { open, toggle } = tree;
  const notes = Object.entries(canvas.notes).filter(([, n]) => typeof n.x === 'number' && onPage(canvas, n.page, page));
  const boards = canvas.order.filter((f) => canvas.boards[f] && onPage(canvas, canvas.boards[f].page, page));
  // items and artboards share the tree's top level: Alt on an eye keeps one of them
  const siblings = [...notes.map(([id, n]) => ({ key: `note:${id}`, hidden: !!n.hidden })), ...boards.map((f) => ({ key: f, hidden: !!canvas.boards[f].hidden }))];
  return (
    <LayersBox tree={tree}>
      {notes.map(([id, n]) => (
        <LayerRow
          key={id}
          dataKey={`note:${id}`}
          depth={0}
          role={ITEM_ICON[n.kind ?? ''] ?? 'Note'}
          name={itemName(t, n)}
          label={n.text ? firstLine(n.text) : undefined}
          selected={sel?.kind === 'note' && sel.id === id}
          onSelect={() => useStore.setState({ selection: { kind: 'note', id } })}
          switches={{
            hide: { on: !!n.hidden, inherited: false, set: (on) => updateNote(id, { hidden: on || undefined }, on ? 'hidden' : 'shown'), solo: () => setFlags(soloPlan(siblings, `note:${id}`), 'hide') },
            lock: { on: !!n.locked, inherited: false, set: (on) => updateNote(id, { locked: on || undefined }, on ? 'locked' : 'unlocked') },
          }}
        />
      ))}
      {boards.map((f) => (
        <BoardRow key={f} file={f} title={canvas.boards[f].title || f} open={open} toggle={toggle} solo={() => setFlags(soloPlan(siblings, f), 'hide')} />
      ))}
      {!notes.length && !boards.length && <div className="empty">{t('panel.layers.empty')}</div>}
    </LayersBox>
  );
}

/** One slide's or scene's elements (the deck's other slides live in the strip). `away`: motion's off-screen elements. */
export function ElementLayers({ file, away }: { file: string; away?: Map<number, string> }) {
  const { t } = useTranslation();
  const source = useStore((s) => (file ? display(s, file) : undefined));
  const layers = useMemo(() => (source ? layerTree(parsed(source)) : []), [source]);
  const tree = useTreeState();
  // the root is always open; the rest follows the selection
  return (
    <LayersBox tree={tree}>
      <ElementRows file={file} layers={layers} depth={0} open={tree.open} toggle={tree.toggle} above={{ hidden: false, locked: false }} away={away} />
    </LayersBox>
  );
}

/** The layers tree of whatever is open: a canvas, or the slide on stage (a scene's goes through `ElementLayers` with its off-screen times). */
export function LayerTree() {
  const slides = useStore((s) => s.kind === 'slides');
  const slide = useStore((s) => s.slide);
  if (!slides) return <CanvasLayers />;
  return slide ? <ElementLayers file={slideFile(slide)} /> : <div className="layers" />;
}
