/**
 * Editability: whether a surface may change what it shows, as one value (`.design/editability.md`).
 * A viewer and an editor are the same component; this says which of the two it is being.
 */

/**
 * - `edit`: changes are made and kept (queued and saved).
 * - `preview`: changes are made and shown in this window, never saved (a kind preview, a host with no write).
 * - `read`: nothing changes; controls refuse or are off.
 */
export type EditMode = 'edit' | 'preview' | 'read';

/** Why a surface is not `edit`. */
export type EditReason =
  | 'kind-preview' // `?kind=<kind>&preview=1`: one kind mounted without the portal
  | 'no-write' // the backend or host grants no `write`
  | 'viewer' // asked to only view (`?readonly=1`, a Viewing toggle)
  | 'not-writable' // the file itself cannot be written back
  | 'locked-code' // a design system kept in step with a codebase
  | 'locked-off'; // a design system that says it is not edited

export interface Editability {
  mode: EditMode;
  reason?: EditReason;
}

export interface EditabilityInput {
  /** the backend / host grants `write` */
  canWrite: boolean;
  /** this window is a kind preview */
  kindPreview?: boolean;
  /** asked to view only */
  viewer?: boolean;
  /** the source file accepts writes (default true) */
  fileWritable?: boolean;
  /** a design system's `editing` key */
  lock?: 'code' | 'off';
}

/** Most restrictive wins: read before preview before edit. */
export function resolveEditability(i: EditabilityInput): Editability {
  if (i.viewer) return { mode: 'read', reason: 'viewer' };
  if (i.fileWritable === false) return { mode: 'read', reason: 'not-writable' };
  if (i.lock) return { mode: 'read', reason: i.lock === 'code' ? 'locked-code' : 'locked-off' };
  if (!i.canWrite) return { mode: 'preview', reason: 'no-write' };
  if (i.kindPreview) return { mode: 'preview', reason: 'kind-preview' };
  return { mode: 'edit' };
}

/** A change is made at all (kept or only shown). */
export const canChange = (e: Editability): boolean => e.mode !== 'read';

/** A change is saved. */
export const keepsChanges = (e: Editability): boolean => e.mode === 'edit';
