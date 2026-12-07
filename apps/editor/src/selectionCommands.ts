import { useStore } from './store';
import { newUndoGroup } from './editEngine';
import { post } from './components/canvas/frameBridge';

/**
 * Batch geometry commands, sent to the stage frame that measured the elements
 * (`.design/multi-select.md`): nudge, set position/size, align and distribute.
 * The runtime answers with the declarations to write (`styleSets`), so a flow
 * child that has to move becomes absolute with its measured box. Every file the
 * selection touches shares one undo group, so the whole action steps back once.
 */

function tidsByFile(): Map<string, number[]> {
  const m = new Map<string, number[]>();
  for (const sel of useStore.getState().selected) {
    if (sel.kind !== 'el') continue;
    const list = m.get(sel.file) ?? [];
    list.push(sel.tid);
    m.set(sel.file, list);
  }
  return m;
}

export function nudgeSelection(dx: number, dy: number): boolean {
  const files = tidsByFile();
  if (!files.size) return false;
  const group = newUndoGroup();
  for (const [file, tids] of files) post(file, { dc: 'moveSel', tids, dx, dy, group });
  return true;
}

export function placeSelection(change: { x?: number; y?: number; w?: number; h?: number }): void {
  const files = tidsByFile();
  if (!files.size) return;
  const group = newUndoGroup();
  for (const [file, tids] of files) post(file, { dc: 'place', tids, ...change, group });
}

/** Align the selected elements of each artboard, slide or scene to their own bounding box. */
export function alignSelection(axis: 'x' | 'y', where: 'start' | 'center' | 'end'): void {
  const files = tidsByFile();
  if (!files.size) return;
  const group = newUndoGroup();
  for (const [file, tids] of files) if (tids.length >= 2) post(file, { dc: 'align', tids, axis, where, group });
}

/** Space the selected elements of each artboard, slide or scene evenly between the first and last. */
export function distributeSelection(axis: 'x' | 'y'): void {
  const files = tidsByFile();
  if (!files.size) return;
  const group = newUndoGroup();
  for (const [file, tids] of files) if (tids.length >= 3) post(file, { dc: 'distribute', tids, axis, group });
}
