import type { DocElement } from './docDecor';

/**
 * Looks: ready-made starting points for a new design system, in groups by what they feel like. A look
 * is the colours, type families, radii and shadows of one theme from html-ppt (MIT, © 2026 lewis, in
 * nexu-io/open-design); `scripts/import-looks.mjs` regenerates `looks.data.ts` from it. To add or retire
 * one, change the script's groups and give its name in @dc/i18n (`ds.look.<id>`; the group is
 * `ds.lookGroup.<group>`); nothing else.
 */
export const LOOK_GROUPS = ['clean', 'editorial', 'bold', 'tech', 'palette', 'platform'] as const;
export type LookGroup = (typeof LOOK_GROUPS)[number];

export interface LookData {
  id: string;
  group: LookGroup;
  /** the platform profile this look is narrowed for (`platformProfile.ts`), written into its tokens.json */
  platform?: string;
  dark: boolean;
  colors: Record<string, string>;
  families: { sans: string; display: string; serif: string; mono: string };
  /** Families to load from Google Fonts, each with the link (and weights) html-ppt loads it by. */
  hosted: { family: string; href: string }[];
  /** Small, medium, large; a theme that gives no length leaves its slot out. */
  radius: (string | null)[];
  /** Raised cards, overlays. */
  shadow: (string | null)[];
  /** html-ppt variables that are not tokens (gradients, letter spacing, easing), by name without `--`. */
  vars: Record<string, string>;
  /** The theme's own rules, on `lk-` classes and our token names. */
  css: string;
  /** What a look says for documents (`DOC_ROLES`): `doc-*` colours (this look's one theme), text styles (size in px, line height, weight) and spacing tokens (px). A role left out follows the generic ones. */
  doc?: {
    colors: Record<string, string>;
    styles: { name: string; size: number; line: number; weight?: number }[];
    space: Record<string, number>;
    /** What it adds to an element beyond the values (`docDecor.ts`): CSS declarations with `{colour}` aliases. */
    decor?: Partial<Record<DocElement, string>>;
  };
}
