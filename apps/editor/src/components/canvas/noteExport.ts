/**
 * The picture an image item shows, as a PNG: the file's own pixels through the
 * element's crop (or the old cover fit when it has none), drawn at the frame's
 * size. Used by "Save as PNG" and "Copy as PNG" on a selected canvas picture,
 * so what is handed out is what the canvas draws. `.design/image-crop.md`.
 */
import { clampCrop, coverCrop, type CropRect, type NoteEntry } from '@dc/core';
import { api } from '../../api';
import { copyImage, saveImage } from '../../imageExport';

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('image'));
    im.src = url;
  });
}

/** The picture of an image item: the crop region painted into the element's frame at `scale` device pixels. */
export async function noteImageBlob(note: NoteEntry, project: string, scale = 2): Promise<Blob> {
  if (!note.src) throw new Error('no image');
  const url = /^(https?:|data:|blob:)/.test(note.src) ? note.src : api.rawBase(project) + note.src;
  const im = await loadImage(url);
  const nw = im.naturalWidth || Math.round(note.w ?? 1);
  const nh = im.naturalHeight || Math.round(note.h ?? 1);
  const crop: CropRect = note.crop ? clampCrop(note.crop, 1e-4) : coverCrop(nw, nh, note.w ?? nw, note.h ?? nh);
  const w = Math.max(1, Math.round((note.w ?? nw) * scale));
  const h = Math.max(1, Math.round((note.h ?? nh) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.drawImage(im, crop.x * nw, crop.y * nh, crop.w * nw, crop.h * nh, 0, 0, w, h);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas'))), 'image/png'),
  );
}

const nameOf = (note: NoteEntry) => `${(note.alt || 'image').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'image'}.png`;

/** Save the selected picture's cropped PNG; one toast either way. */
export function saveNotePng(note: NoteEntry, project: string): Promise<boolean> {
  const name = nameOf(note);
  return saveImage(name.replace(/\.png$/, '@2x.png'), () => noteImageBlob(note, project));
}

/** Put the selected picture's cropped PNG on the clipboard (download when the browser refuses). */
export function copyNotePng(note: NoteEntry, project: string): Promise<boolean> {
  return copyImage(nameOf(note), () => noteImageBlob(note, project));
}
