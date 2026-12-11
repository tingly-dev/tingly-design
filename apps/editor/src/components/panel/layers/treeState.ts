import { selectionModifiers } from '@dc/core';
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import type { Sel, Selection } from '../../../store/selection';

/**
 * Which rows are open and which are ticked together, and the Shift / ⌘-click rules that turn row
 * clicks into the one selection the stage draws. The tree supplies current selection reads, the row
 * key helpers and the selection action through `TreeCtx`, and passes the selected-keys string from
 * its own subscription; row dragging stays in `LayerTree.tsx` for the next step.
 */

export interface TreeCtx {
  /** the store's current primary selection, read at click time */
  getSelection(): Selection;
  /** a row key → the selection it addresses */
  selectionOf(key: string): Sel | null;
  /** the selection's own row key */
  keyOf(sel: Selection): string | null;
  /** set the stage's selection from these rows and leave note typing */
  select(sels: Sel[], primary: Sel | null): void;
}

export interface TreeSelection {
  box: React.RefObject<HTMLDivElement | null>;
  open: Set<string>;
  toggle: (key: string) => void;
  marked: Set<string>;
  setMarked: React.Dispatch<React.SetStateAction<Set<string>>>;
  mark: (key: string, e: React.MouseEvent) => boolean;
  /** open these rows as well, keeping the ones already open */
  expand: (keys: string[]) => void;
}

export function useTreeSelection(ctx: TreeCtx, selectedKeys: string): TreeSelection {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [marked, setMarked] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const keep = (m: Set<string>) => setMarked(m.size > 1 ? m : new Set());
  /** The tree's ticked rows drive the one selection the stage draws: a range or a toggled set. */
  const selectKeys = (keys: string[], primary: string) => {
    const sels = keys.map((k) => ctx.selectionOf(k)).filter((x): x is Sel => !!x);
    const p = ctx.selectionOf(primary);
    ctx.select(sels, p);
  };
  /** Shift-click ticks the rows from the last one clicked to this one; ⌘/Ctrl-click adds or drops one. True when the click was one of those. */
  const mark = (key: string, e: React.MouseEvent): boolean => {
    const cur = ctx.keyOf(ctx.getSelection());
    const mods = selectionModifiers(e);
    if (mods.shift) {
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
    if (mods.toggle) {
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
  const expand = (keys: string[]) => setOpen((o) => new Set([...o, ...keys]));

  // the tree's ticked rows are the one selection the stage draws (`.design/multi-select.md`): a multi-selection
  // made on the stage marks its rows here, and a stage click that collapses it unmarks them
  useEffect(() => {
    const keys = selectedKeys ? selectedKeys.split('|') : [];
    setMarked(new Set(keys.length > 1 ? keys : []));
  }, [selectedKeys]);

  return { box, open, toggle, marked, setMarked, mark, expand };
}
