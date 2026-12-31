import { ATTACH_LIMITS, attachmentKind, type Attachment } from '@dc/core';
import { api, canCallApi } from './api';
import { readPref, writePref } from './local';
import { t } from './i18n';

/**
 * Files and images attached to a request. In the browser they are read for
 * the model (images scaled down to what it looks at, text files as text,
 * PDFs as they are) and kept in the project's uploads/ folder as the person
 * gave it the moment they are chosen, so later requests and Claude Code can
 * use them again. The request bar's composer draws the chips.
 */

/** An attachment on its way, with a preview for the chip. */
export interface Attached extends Attachment {
  key: string;
  /** an object URL for an image's thumbnail */
  preview?: string;
  /** bytes as sent to the model */
  size: number;
  /** what is kept in the project: the file itself, or the scaled copy when the file is too big to keep */
  keep: File;
}

/** The server keeps files up to this size (MAX_ASSET). */
const KEEP_BYTES = 20 * 1024 * 1024;

function base64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** An image as the model gets it: scaled so its longest side is at most 1568 px, re-encoded only when it had to shrink or is too big. */
async function fitImage(file: Blob, mediaType: string): Promise<{ blob: Blob; mediaType: string }> {
  // a GIF that fits goes as it is (the model reads its first frame); a larger one goes as its first frame, re-encoded, and the project keeps the GIF
  if (mediaType === 'image/gif' && file.size <= ATTACH_LIMITS.imageBytes) return { blob: file, mediaType };
  const img = await loadImage(file);
  const k = Math.min(1, ATTACH_LIMITS.imageSide / Math.max(img.naturalWidth, img.naturalHeight));
  if (k === 1 && file.size <= ATTACH_LIMITS.imageBytes) return { blob: file, mediaType };
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  // WebP keeps transparency and stays small
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', 0.9));
  if (!blob) throw new Error(t('app.attach.convertFailed'));
  return { blob, mediaType: blob.type || 'image/webp' };
}

let seq = 0;

/** Reads one file into an attachment, or throws with the reason in words. */
export async function readAttachment(file: File): Promise<Attached> {
  const pasted = !file.name;
  const ext = file.type.slice(file.type.indexOf('/') + 1).replace('jpeg', 'jpg');
  const name = pasted ? (file.type.startsWith('image/') ? `${t('app.attach.pastedImage')}.${ext}` : 'file') : file.name;
  // a pasted image has no name: it is kept as pasted-<hash>.png
  const k = attachmentKind(name, file.type);
  if (!k) throw new Error(t('app.attach.unsupported', { name }));
  const key = `a${++seq}`;
  if (k.kind === 'image') {
    const { blob, mediaType } = await fitImage(file, k.mediaType);
    if (blob.size > ATTACH_LIMITS.imageBytes) throw new Error(t('app.attach.tooLarge', { name, size: '5 MB' }));
    const keepName = pasted || !attachmentKind(name) ? `${pasted ? 'pasted' : name}.${ext}` : name;
    const keep = file.size <= KEEP_BYTES ? new File([file], keepName, { type: file.type }) : new File([blob], keepName.replace(/\.[^.]+$/, '') + '.webp', { type: mediaType });
    return { key, name, kind: 'image', mediaType, data: base64(await blob.arrayBuffer()), size: blob.size, preview: URL.createObjectURL(blob), keep };
  }
  if (k.kind === 'pdf') {
    if (file.size > ATTACH_LIMITS.pdfBytes) throw new Error(t('app.attach.tooLarge', { name, size: '10 MB' }));
    return { key, name, kind: 'pdf', mediaType: k.mediaType, data: base64(await file.arrayBuffer()), size: file.size, keep: file };
  }
  const text = await file.text();
  if (text.length > ATTACH_LIMITS.textChars) throw new Error(t('app.attach.tooLong', { name, k: ATTACH_LIMITS.textChars / 1000 }));
  // kept under a name the server knows the kind of
  const keepName = /\.[A-Za-z0-9]+$/.test(name) && attachmentKind(name) ? name : `${name}.txt`;
  return { key, name, kind: 'text', mediaType: k.mediaType, data: text, size: file.size, keep: new File([file], keepName, { type: file.type || 'text/plain' }) };
}

/** What a request carries: the attachment as the model reads it, kept in the project at `path`. */
export type KeptAttachment = Attachment & { path: string };

/**
 * Reads one picked, pasted or dropped file for the model and keeps it in the project's uploads/
 * at once (named by content, so a file attached twice is kept once), the way Tingly Box's
 * composer uploads a file when it is chosen. Throws with the reason in words.
 */
async function keepOne(project: string, file: File): Promise<{ attachment: KeptAttachment; created: boolean }> {
  const a = await readAttachment(file);
  // the composer draws its own thumbnail from the file
  if (a.preview) URL.revokeObjectURL(a.preview);
  const { path, created } = await api.upload(project, a.keep, 'uploads');
  return { attachment: { name: a.name, kind: a.kind, mediaType: a.mediaType, data: a.data, path }, created: !!created };
}

// --- uploads nobody sent ---------------------------------------------------------------------
// A file is kept when it is chosen, so one taken off the request, or left in a box that was never
// sent (the page closed), must not stay in uploads/. The server remembers the uploads it created
// and takes one back on request (`discardUpload`, refusing a file that was there before or was
// sent); the bar asks it for each one it took off, and, at the next start, for the ones a closed
// page left behind (listed in this browser per project). The server also sweeps what is left
// unsent for a day. See .design/composer.md §5.

const PENDING = (project: string) => `dc.attach.pending.${project}`;

function pendingOf(project: string): string[] {
  try {
    const v = JSON.parse(readPref(PENDING(project)) || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function setPending(project: string, paths: string[]): void {
  writePref(PENDING(project), paths.length ? JSON.stringify([...new Set(paths)]) : '');
}

/** The request was handed over with these: they are the project's now. */
export function settleAttachments(project: string, sent: { path?: string }[]): void {
  const done = new Set(sent.map((a) => a.path));
  setPending(project, pendingOf(project).filter((p) => !done.has(p)));
}

/** Take back uploads that were never sent (each only if this browser uploaded it and it was new). */
export function discardAttachments(project: string, paths: string[]): void {
  const mine = new Set(pendingOf(project));
  const gone = paths.filter((p) => mine.has(p));
  if (!gone.length) return;
  setPending(project, [...mine].filter((p) => !gone.includes(p)));
  if (!canCallApi('discardUpload')) return;
  for (const p of gone) void api.discardUpload(project, p).catch(() => {});
}

/** Uploads a page closed before sending left behind, except those still in a box. */
export function discardLeftovers(project: string, inBox: string[]): void {
  const keep = new Set(inBox);
  discardAttachments(project, pendingOf(project).filter((p) => !keep.has(p)));
}

/**
 * The composer's `attach`: reads and keeps each file in order. One that cannot be attached
 * refuses the whole pick with its reason (the composer shows it under the chips), and takes back
 * what this pick had already kept.
 */
export async function attachFiles(project: string, files: File[]): Promise<KeptAttachment[]> {
  const out: { attachment: KeptAttachment; created: boolean }[] = [];
  try {
    for (const f of files) {
      const kept = await keepOne(project, f);
      out.push(kept);
      if (kept.created) setPending(project, [...pendingOf(project), kept.attachment.path]);
    }
  } catch (e) {
    discardAttachments(project, out.filter((k) => k.created).map((k) => k.attachment.path));
    throw e;
  }
  return out.map((k) => k.attachment);
}
