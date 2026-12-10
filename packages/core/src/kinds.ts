/**
 * The six project kinds, as one shared vocabulary: the editor, server, launcher and each format module
 * name a kind without importing a format module for it. `ProjectKind` used to live in `deck.ts`; `deck`
 * re-exports both names so every existing import path keeps working.
 */
export const PROJECT_KINDS = ['design', 'slides', 'design-system', 'dashboard', 'docs', 'motion'] as const;

export type ProjectKind = (typeof PROJECT_KINDS)[number];
