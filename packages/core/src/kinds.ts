/**
 * The six project kinds, as one shared vocabulary: the editor, server, launcher and each format module
 * name a kind without importing a format module for it. `ProjectKind` used to live in `deck.ts`; `deck`
 * re-exports both names so every existing import path keeps working.
 */
export const PROJECT_KINDS = ['design', 'slides', 'design-system', 'dashboard', 'docs', 'motion'] as const;

export type ProjectKind = (typeof PROJECT_KINDS)[number];

/**
 * What each kind has, as data. A question asked of a kind ("does it have pages?") reads this table
 * rather than an `a || b || c` chain, so a new kind fails to compile until it answers every row.
 *
 * - `pages`: the work is a list of fixed-size pages (artboards, slides, scenes) that can be copied,
 *   pasted and sent to another page kind (`.design/cross-kind-pages.md`).
 * - `designSystems`: the index keeps installed design systems (`designSystems`), which can be synced
 *   from their source (`.design/design-system-unified.md`).
 */
export const KIND_TRAITS = {
  design: { pages: true, designSystems: true },
  slides: { pages: true, designSystems: true },
  'design-system': { pages: false, designSystems: false },
  dashboard: { pages: false, designSystems: false },
  docs: { pages: false, designSystems: true },
  motion: { pages: true, designSystems: false },
} as const satisfies Record<ProjectKind, { pages: boolean; designSystems: boolean }>;

type Traits = typeof KIND_TRAITS;
type KindsWith<T extends keyof Traits[ProjectKind]> = { [K in ProjectKind]: Traits[K][T] extends true ? K : never }[ProjectKind];

/** A kind whose work is a list of pages: canvas, slides, motion. */
export type PageKind = KindsWith<'pages'>;
/** A kind that installs design systems: canvas, slides, docs. */
export type DsKind = KindsWith<'designSystems'>;

export const isPageKind = (kind: ProjectKind | null | undefined): kind is PageKind => !!kind && KIND_TRAITS[kind].pages;
export const isDsKind = (kind: ProjectKind | null | undefined): kind is DsKind => !!kind && KIND_TRAITS[kind].designSystems;
