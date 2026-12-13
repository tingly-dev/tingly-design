import { host, supports } from './sdk/runtime';
import { route } from './surface';

/**
 * A kind preview: one kind's editor mounted without the portal (`?kind=<kind>&preview=1`).
 * The address says which kind before anything loads, so only that kind's chunk is fetched
 * (`.design/suite-architecture.md` §2.3).
 *
 * A preview is read-only against its project: changes live in this window (`previewEdits` in the
 * store) and go nowhere, and every request that would write is refused (`call` in `api.ts`).
 * Whether a preview may ever save, and to what, is still the open question in the design note.
 */

/** This window previews one kind, so it never saves. */
export function previewReadOnly(): boolean {
  return !supports('write') || (!host && route.active);
}

/** The same address with the preview parameters taken off: the project, opened for editing. */
export function editorUrl(project: string, search: string = location.search): string {
  const q = new URLSearchParams(search);
  q.delete('preview');
  q.delete('kind');
  q.delete('presenter');
  q.set('p', project);
  return `?${q.toString()}`;
}
