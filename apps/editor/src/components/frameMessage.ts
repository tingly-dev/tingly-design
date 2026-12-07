import type { RefObject } from 'react';
import { elementSource, type FromRuntime } from '@dc/core';
import { display, parsed, useStore, type State } from '../store';
import { editElement } from '../editEngine';
import { openExpand } from '../expand';

/** After a move the element's tid changes; find it again by its own source text. */
function follow(file: string, slice: string | null, fallback: number): number {
  const src = display(useStore.getState(), file);
  if (!src || !slice) return fallback;
  return parsed(src).elements.find((e) => src.slice(e.range.start, e.range.end) === slice)?.tid ?? fallback;
}

type Common = FromRuntime;

/**
 * The frame messages an artboard and a slide handle the same way (`Board` and
 * `SlideFrame`): what the runtime measured, how many elements it has, the form
 * to expand one into, a move to the same file's another artboard/slide, a resize.
 * Answers whether it was one of these, so the caller's switch can keep its own.
 */
export function applyFrameMessage(file: string, m: Common, frame: RefObject<HTMLIFrameElement | null>, s: State): boolean {
  switch (m.dc) {
    case 'inspect':
      if (!m.info || (s.selection?.kind === 'el' && s.selection.file === file)) useStore.setState({ inspect: m.info });
      return true;
    case 'counts':
      useStore.setState((st) => ({ counts: { ...st.counts, [file]: m.counts } }));
      return true;
    case 'expand':
      openExpand(file, m.tid, m.rect, frame.current!, m.near);
      return true;
    case 'move': {
      const src = display(s, file);
      const slice = src ? elementSource(parsed(src), m.tid) : null;
      if (editElement(file, [{ kind: 'moveTo', tid: m.tid, target: m.target, where: m.where }]))
        useStore.setState({ selection: { kind: 'el', file, tid: follow(file, slice, m.tid) } });
      return true;
    }
    case 'resize':
      editElement(file, [{ kind: 'styles', tid: m.tid, set: m.set }]);
      return true;
    default:
      return false;
  }
}
