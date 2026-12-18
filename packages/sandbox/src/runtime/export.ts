import { post } from '../post';

/**
 * The artboard's pictures: one element (or the whole board) as a PNG through html-to-image, and the
 * board as it is drawn now as a stand-alone HTML page. The runtime supplies the mount, the element
 * lookup, the selection it blanks for the picture and the overlay it clears; the module holds no
 * state. Errors, sizes, when the picture is taken and the messages back are unchanged.
 */

export interface ExportCtx {
  mount: HTMLElement;
  instances(tid: number): Element[];
  get selected(): number | null;
  setSelected(tid: number | null): void;
  /** the in-frame selection overlay, cleared so it is not in the picture */
  overlay: HTMLElement;
}

/** What went wrong in a picture: html-to-image rejects with the failing <img>'s load Event, which has no message of its own. */
function exportError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return typeof err === 'string' && err ? err : 'the picture could not be made';
}

/** How long the timer behind a picture's animation frame waits, when the frame itself does not run. */
const FRAME_FALLBACK_MS = 100;

/**
 * html-to-image waits for an animation frame after it has decoded the picture it drew. A frame that
 * is off screen — an artboard panned out of view, or one just mounted and not painted yet — may not
 * get one for a long time, and the export would sit there until its timeout. The picture only needs
 * the decode, not the visual frame, so give each wait a timer as well: on a visible frame the real
 * animation frame still comes first, and on one that is not painted the timer takes over.
 */
async function withFrameFallback<T>(run: () => Promise<T>): Promise<T> {
  const raf = window.requestAnimationFrame;
  const caf = window.cancelAnimationFrame;
  const pending = new Map<number, { timer: ReturnType<typeof setTimeout>; done: boolean }>();
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const entry = { timer: 0 as unknown as ReturnType<typeof setTimeout>, done: false };
    const fire = (time: number) => {
      if (entry.done) return;
      entry.done = true;
      clearTimeout(entry.timer);
      pending.delete(id);
      cb(time);
    };
    const id = raf.call(window, fire);
    entry.timer = setTimeout(() => fire(performance.now()), FRAME_FALLBACK_MS);
    pending.set(id, entry);
    return id;
  }) as typeof window.requestAnimationFrame;
  window.cancelAnimationFrame = ((id: number) => {
    const entry = pending.get(id);
    if (entry) {
      entry.done = true;
      clearTimeout(entry.timer);
      pending.delete(id);
    }
    caf.call(window, id);
  }) as typeof window.cancelAnimationFrame;
  try {
    return await run();
  } finally {
    for (const entry of pending.values()) clearTimeout(entry.timer);
    pending.clear();
    window.requestAnimationFrame = raf;
    window.cancelAnimationFrame = caf;
  }
}

/**
 * `fontCss` is the board's web fonts with their files inlined, built by the editor: this frame may not
 * fetch the sheets its <helmet> names, and a picture drawn in a foreignObject loads no font of its own,
 * so without it the text is set in the fallback face while the layout keeps the real one's measure.
 */
export async function exportPng(ctx: ExportCtx, id: string, scale: number, tid?: number, fontCss?: string, waitForAssets = false): Promise<void> {
  const prevSel = ctx.selected;
  try {
    const node = (tid === undefined ? ctx.mount.querySelector('[data-dc-tid]') : ctx.instances(tid)[0]) as HTMLElement | null;
    if (!node) throw new Error('nothing to export');
    if (waitForAssets) {
      // A fresh worker frame commits before its images and fonts have necessarily loaded.
      void node.offsetWidth;
      await Promise.all([document.fonts.ready, ...Array.from(node.querySelectorAll('img[src]'), img => (img as HTMLImageElement).decode())]);
    }
    const broken = [...node.querySelectorAll('img')].find((i) => i.complete && !i.naturalWidth && i.getAttribute('src'));
    if (broken) throw new Error(`could not load the picture ${broken.getAttribute('src')!.slice(0, 120)}`);
    const { toPng } = await import('html-to-image');
    ctx.setSelected(null);
    ctx.overlay.innerHTML = '';
    const dataUrl = await withFrameFallback(() => toPng(node, { pixelRatio: scale, skipFonts: true, fontEmbedCSS: fontCss, cacheBust: false }));
    post({ dc: 'exported', id, dataUrl });
  } catch (err) {
    post({ dc: 'exported', id, error: exportError(err) });
  } finally {
    ctx.setSelected(prevSel);
  }
}

/**
 * The artboard as it is drawn now, as a page that stands alone: the document with the selection overlay,
 * scripts and security policy taken out, and the size of the artboard's root. The canvas's PDF lays one of
 * these on each page; what is already drawn needs no runtime.
 */
export function snapshot(ctx: ExportCtx, id: string): void {
  try {
    const node = ctx.mount.querySelector('[data-dc-tid]') as HTMLElement | null;
    if (!node) throw new Error('nothing to export');
    const broken = [...node.querySelectorAll('img')].find((i) => i.complete && !i.naturalWidth && i.getAttribute('src'));
    if (broken) throw new Error(`could not load the picture ${broken.getAttribute('src')!.slice(0, 120)}`);
    const r = node.getBoundingClientRect();
    const copy = document.documentElement.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('script, meta[http-equiv], [aria-hidden="true"][style*="2147483647"], [data-dc-pointers]').forEach((n) => n.remove());
    // a text being retyped right now is drawn with its editing outline: print it as it will be
    copy.querySelectorAll<HTMLElement>('[contenteditable]').forEach((n) => {
      n.removeAttribute('contenteditable');
      n.style.outline = '';
      n.style.outlineOffset = '';
    });
    post({ dc: 'snapshotted', id, html: `<!doctype html>${copy.outerHTML}`, size: [Math.ceil(r.width), Math.ceil(r.height)] });
  } catch (err) {
    post({ dc: 'snapshotted', id, error: exportError(err) });
  }
}
