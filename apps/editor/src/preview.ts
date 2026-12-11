import { PROJECT_KINDS, type ProjectKind } from '@dc/core';

/**
 * A kind preview: one kind's editor mounted without the portal (`?kind=<kind>&preview=1`).
 * The address says which kind before anything loads, so only that kind's chunk is fetched
 * (`.design/suite-architecture.md` §2.3).
 *
 * A preview is read-only against its project: changes live in this window (`previewEdits` in the
 * store) and go nowhere, and every request that would write is refused (`call` in `api.ts`).
 * Whether a preview may ever save, and to what, is still the open question in the design note.
 */

export interface PreviewRoute {
  /** the kind named in the address, when it is one we ship */
  kind: ProjectKind | null;
  /** `kind` exactly as typed, so a mistake can be shown back */
  requested: string | null;
  project: string | null;
  /** `preview=1` is in the address */
  active: boolean;
}

export const isProjectKind = (value: string | null | undefined): value is ProjectKind =>
  (PROJECT_KINDS as readonly string[]).includes(value ?? '');

export function readPreviewRoute(search: string = location.search): PreviewRoute {
  const q = new URLSearchParams(search);
  const requested = q.get('kind');
  return { active: q.get('preview') === '1', kind: isProjectKind(requested) ? requested : null, requested, project: q.get('p') };
}

// the surface of this window is fixed when it loads: opening another project keeps it a preview
let cached: PreviewRoute | null = null;
export function previewRoute(): PreviewRoute {
  return (cached ??= readPreviewRoute());
}

/** This window previews one kind, so it never saves. */
export function previewReadOnly(): boolean {
  return previewRoute().active;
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
