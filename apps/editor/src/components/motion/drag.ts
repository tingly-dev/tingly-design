/** Follow a pointer drag on the window: `move` on each pointermove, `end(true)` on release, `end(false)` on Escape. */
export function listenDrag(move: (ev: PointerEvent) => void, end: (commit: boolean) => void): void {
  let done = false;
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('keydown', key, true);
    end(commit);
  };
  const up = () => finish(true);
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    ev.stopPropagation();
    finish(false);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('keydown', key, true);
}
