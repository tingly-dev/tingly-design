import type { RootMeasure, ToRuntime } from '@dc/core';

/**
 * The live artboard frames, kept apart from `Board.tsx` so the panel, menus, slides and exports can
 * talk to them without importing the canvas component (which imports them back).
 */
/** Live artboard frames, so the panel, menus and export can talk to them. */
export const frames = new Map<string, HTMLIFrameElement>();

/** Frames whose runtime is answering a root measurement, by request id. */
const rootWaits = new Map<string, (m: RootMeasure) => void>();

type Rendered = Extract<ToRuntime, { dc: 'render' }>;
/** What each frame was last asked to draw beside its source: an export reads the fonts it loads from there. */
const rendered = new Map<string, Pick<Rendered, 'files' | 'faces' | 'base'>>();

export function post(file: string, msg: ToRuntime): void {
  if (msg.dc === 'render') rendered.set(file, { files: msg.files, faces: msg.faces, base: msg.base });
  frames.get(file)?.contentWindow?.postMessage(msg, '*');
}

/** The imported boards, installed design-system faces and file address a frame last drew with. */
export function lastRender(file: string): Pick<Rendered, 'files' | 'faces' | 'base'> | undefined {
  return rendered.get(file);
}

/** A frame's answer to a `measureRoot` request. */
export function resolveRoot(id: string, measure: RootMeasure): void {
  rootWaits.get(id)?.(measure);
}

/** Ask an artboard where its root element is drawn; a cross-artboard drop needs it to keep the page position. */
export async function measureRoot(file: string, at?: { x: number; y: number }): Promise<RootMeasure> {
  const fallback: RootMeasure = { rect: { x: 0, y: 0, w: 0, h: 0 }, borderLeft: 0, borderTop: 0, scrollLeft: 0, scrollTop: 0, position: 'static' };
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve) => {
    const timer = setTimeout(() => (rootWaits.delete(id), resolve(fallback)), 800);
    rootWaits.set(id, (m) => {
      clearTimeout(timer);
      rootWaits.delete(id);
      resolve(m);
    });
    post(file, at ? { dc: 'measureRoot', id, at } : { dc: 'measureRoot', id });
  });
}
