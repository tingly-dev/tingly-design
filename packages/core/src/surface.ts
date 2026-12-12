import { isSurface, type HostMessage, type Surface } from './embed';
import { PROJECT_KINDS, type ProjectKind } from './kinds';

/** A product id is local to a deployment. Only its mount travels over protocol 2. */
export interface SurfaceDefinition {
  id: string;
  mount: Surface;
  matches: (query: URLSearchParams) => boolean;
  kinds: readonly ProjectKind[];
  /** Absent values inherit the document brand and server/browser preferences. */
  brand?: string;
  theme?: string;
  language?: 'en' | 'zh';
  identity: 'anonymous' | 'host';
  capabilities: 'server' | 'host';
}

const defaults = { kinds: PROJECT_KINDS, identity: 'anonymous', capabilities: 'server' } as const;
export const BUILTIN_SURFACES = {
  preview: { ...defaults, id: 'preview', mount: 'preview', matches: q => q.get('preview') === '1' && q.get('presenter') !== '1' },
  console: { ...defaults, id: 'console', mount: 'console', matches: q => !!q.get('p') },
  portal: { ...defaults, id: 'portal', mount: 'portal', matches: () => true },
} satisfies Record<Surface, SurfaceDefinition>;

/** Select the mount first, then its product variant. A broad console rule must never turn a
 * read-only preview into an editable console. A presenter still inherits the URL's write guard. */
export function resolveSurface(search: string, variants: readonly SurfaceDefinition[] = []) {
  const q = new URLSearchParams(search);
  const { preview, console, portal } = BUILTIN_SURFACES;
  const base = preview.matches(q) ? preview : console.matches(q) ? console : portal;
  const definition: SurfaceDefinition = variants.find(d => d.mount === base.mount && d.matches(q)) ?? base;
  const requested = q.get('kind');
  const known = PROJECT_KINDS.find(k => k === requested) ?? null;
  const excluded = known !== null && !definition.kinds.includes(known);
  const kind = excluded ? null : known;
  return { definition, requested, excluded, kind, project: q.get('p'), active: q.get('preview') === '1' };
}

const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** Protocol 2 navigation: null means stay here; the empty search opens home. A surface hint
 * cannot override an address or invent the project/kind missing from an incomplete open. */
export function surfaceSearch({ project, search, surface }: Omit<Extract<HostMessage, { type: 'tingly-design:open' }>, 'type'>): string | null {
  if (typeof search === 'string' && search.startsWith('?')) {
    const route = resolveSurface(search);
    if (PROJECT_NAME.test(route.project ?? '') || (route.active && route.requested)) return search;
  }
  if (typeof project === 'string' && PROJECT_NAME.test(project)) return `?p=${encodeURIComponent(project)}`;
  if (project != null && project !== '') return null;
  const target = isSurface(surface) ? BUILTIN_SURFACES[surface] : BUILTIN_SURFACES.portal;
  return target.matches(new URLSearchParams()) ? '' : null;
}
