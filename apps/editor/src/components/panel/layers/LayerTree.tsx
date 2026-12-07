import type React from 'react';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HIDE_ATTR, LOCK_ATTR, layerTree, slideFile, type Layer } from '@dc/core';
import { canvasOf, display, parsed, selKey, toast, useCanvas, useStore, type Sel } from '../../../store';
import { editElement, newUndoGroup } from '../../../editEngine';
import { focusBoard, onPage } from '../../canvas/view';
import { updateBoard, updateNote } from '../../../actions';
import { allFlagged, keyOf, selectionOf, setFlags, soloPlan } from '../../../layerFlags';
import { setSelection } from '../../../selection';
import { moveRowsToBoard } from '../../../canvasMove';
import { t as tr } from '../../../i18n';
import { Close, Eye, EyeOff, Lock, Unlock } from '../../icons';
import { firstLine, itemIcon, itemName, roleName } from './names';
import { LayerRow, Marks, TreeActions } from './rows';
import { useTreeSelection, type TreeCtx } from './treeState';
import { useTreeDrag, type DragCtx } from './treeDrag';

export { itemName, roleName } from './names';

/**
 * One tree for every kind: the same row (chevron, icon, name, “label”, hide
 * and lock) whether the thing is an artboard, a canvas item, a slide's element
 * or a scene's element. What differs per kind is only where the rows come from:
 * `CanvasLayers` (items, artboards, their elements), `ElementLayers` (one
 * slide's or scene's elements). Hide and lock are written into the files, as
 * `data-hide` / `data-lock` on an element and `hidden` / `locked` on an item or
 * artboard in canvas.json, so Claude Code and a hand edit see them too.
 */

/** What the tree state slice needs from this file; the adapter holds no state of its own. */
const treeCtx: TreeCtx = {
  getSelection: () => useStore.getState().selection,
  selectionOf: (key) => selectionOf(key),
  keyOf: (sel) => keyOf(sel),
  select: (sels, primary) => {
    setSelection(sels, primary);
    useStore.setState({ editingNote: null });
  },
};

/** What the drag slice needs from this file; the adapter holds no state of its own. */
const dragCtx: DragCtx = {
  getSelection: () => useStore.getState().selection,
  selectionOf: (key) => selectionOf(key),
  keyOf: (sel) => keyOf(sel),
  display: (file) => display(useStore.getState(), file),
  canvas: () => canvasOf(useStore.getState()),
  parse: (src) => parsed(src),
  toast: (text) => toast(text),
  selectElement: (file, tid) => useStore.setState({ selection: { kind: 'el', file, tid }, editingNote: null }),
  editElement: (file, ops, actor, group) => editElement(file, ops, actor, group),
  newUndoGroup: () => newUndoGroup(),
  moveRows: (from, tids, to, target, where, group) => moveRowsToBoard(from, tids, to, target, where, group),
};

/** Which rows are open, expanded down to the selection and scrolled into view when it changes. */
function useTreeState() {
  const sel = useStore((s) => s.selection);
  const selectedKeys = useStore((s) => s.selected.map(selKey).join('|'));
  const tree = useTreeSelection(treeCtx, selectedKeys);
  const drag = useTreeDrag(dragCtx, tree, sel);
  return { ...tree, ...drag };
}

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
          role={itemIcon(n.kind)}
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
