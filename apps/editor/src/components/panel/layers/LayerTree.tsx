import { slideFile } from '@dc/core';
import { useStore } from '../../../store';
import { CanvasLayers, ElementLayers } from './containers';

export { ElementLayers } from './containers';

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

/** The layers tree of whatever is open: a canvas, or the slide on stage (a scene's goes through `ElementLayers` with its off-screen times). */
export function LayerTree() {
  const slides = useStore((s) => s.kind === 'slides');
  const slide = useStore((s) => s.slide);
  if (!slides) return <CanvasLayers />;
  return slide ? <ElementLayers file={slideFile(slide)} /> : <div className="layers" />;
}
