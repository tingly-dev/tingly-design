import type { ProjectCard } from '@dc/core/launcher';

export interface PreviewCompleteness {
  complete: boolean;
  /** what the card is missing for its kind, by the name of the field */
  missing: string[];
}

const some = (v: unknown) => Array.isArray(v) && v.length > 0;
const text = (v: unknown) => typeof v === 'string' && v.trim() !== '';

/**
 * Whether a project card carries what its kind draws a preview from. A server that only lists
 * projects can answer a card with the shape but not the content (no slide cover, no motion
 * still, a design system without its colours); the host then reads the files and draws from
 * those (`loadProjectPreview` in `tingly-design/react/preview`).
 */
export function previewCompleteness(card: Pick<ProjectCard, 'kind' | 'preview'> | { kind: ProjectCard['kind']; preview?: unknown }): PreviewCompleteness {
  const p = card.preview as Record<string, unknown> | undefined;
  const missing: string[] = [];
  if (!p || typeof p !== 'object' || p.kind !== card.kind) return { complete: false, missing: ['preview'] };
  const nested = (key: string, field: string) => (p[key] as Record<string, unknown> | undefined)?.[field];
  switch (card.kind) {
    case 'design':
      // a canvas with boards also carries the live board's source; the minimap alone is the older, smaller card
      if (some(p.boards) && !text(nested('board', 'source'))) missing.push('board');
      break;
    case 'slides':
      if (!text(nested('cover', 'source'))) missing.push('cover');
      break;
    case 'motion':
      if (!text(nested('still', 'source'))) missing.push('still');
      break;
    case 'dashboard':
      if (!some(p.datasets)) missing.push('datasets');
      break;
    case 'docs':
      if (!some(p.tabs) && !text(p.excerpt)) missing.push('tabs');
      break;
    case 'design-system':
      if (!some(p.colors) && !text(nested('glance', 'accent')) && !text(nested('glance', 'paper'))) missing.push('colors');
      break;
  }
  return { complete: missing.length === 0, missing };
}

/** `previewCompleteness(card).complete`, for the common case. */
export const isPreviewComplete = (card: Parameters<typeof previewCompleteness>[0]): boolean => previewCompleteness(card).complete;
