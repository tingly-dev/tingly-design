import type { Where } from '@dc/core';
import { display, parsed, useStore } from './store';
import { editElement } from './editEngine';

/**
 * Insert markup into an artboard, slide or scene and return the new element's tid: located by its
 * path, which is stable for everything before it in the file. In its own module because the kind
 * modules (slides, motion, the canvas board) use it and `actions.ts` uses those kinds' commands:
 * importing it from `actions` made the three import each other.
 */

const get = useStore.getState;

function samePath(a: number[], b: number[]) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function insertHtml(file: string, target: number, where: Where, html: string, group?: number): number | null {
  const src = display(get(), file);
  if (!src) return null;
  const before = parsed(src);
  const t = before.elements[target];
  if (!t) return null;
  const kids = t.children.filter((c) => c.kind === 'el').length;
  const path =
    where === 'after'
      ? [...t.path.slice(0, -1), (t.path.at(-1) ?? 0) + 1]
      : where === 'before'
        ? t.path
        : where === 'first'
          ? [...t.path, 0]
          : [...t.path, kids];
  if (!editElement(file, [{ kind: 'insert', target, where, html }], 'human', group)) return null;
  const after = parsed(display(get(), file) ?? '');
  return after.elements.find((e) => samePath(e.path, path))?.tid ?? null;
}
