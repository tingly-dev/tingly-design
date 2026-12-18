const active = new Set<() => void>();
export function stopDrags(): void {
  for (const detach of active) detach();
}

type PointerHandler = (event: PointerEvent) => void;

/** Pair window listeners only. The gesture decides when to detach and whether to commit. */
export function bindWindowDrag({ move, up, cancel, blur }: {
  move: PointerHandler;
  up: PointerHandler;
  cancel?: PointerHandler;
  blur?: () => void;
}): () => void {
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  if (cancel) window.addEventListener('pointercancel', cancel);
  if (blur) window.addEventListener('blur', blur);
  const detach = () => {
    active.delete(detach);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (cancel) window.removeEventListener('pointercancel', cancel);
    if (blur) window.removeEventListener('blur', blur);
  };
  active.add(detach);
  return detach;
}
