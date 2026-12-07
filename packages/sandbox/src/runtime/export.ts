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

export async function exportPng(ctx: ExportCtx, id: string, scale: number, tid?: number): Promise<void> {
  const prevSel = ctx.selected;
  try {
    const node = (tid === undefined ? ctx.mount.querySelector('[data-dc-tid]') : ctx.instances(tid)[0]) as HTMLElement | null;
    if (!node) throw new Error('nothing to export');
    const broken = [...node.querySelectorAll('img')].find((i) => i.complete && !i.naturalWidth && i.getAttribute('src'));
    if (broken) throw new Error(`could not load the picture ${broken.getAttribute('src')!.slice(0, 120)}`);
    const { toPng } = await import('html-to-image');
    ctx.setSelected(null);
    ctx.overlay.innerHTML = '';
    const dataUrl = await toPng(node, { pixelRatio: scale, skipFonts: true, cacheBust: false });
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
