/**
 * Tingly Box's size scales as CSS custom properties, for the editor's plain-CSS chrome.
 *
 * Tingly Box keeps its scales as TypeScript constants that its components spread into `sx`
 * (`fontSizes`, `fontWeights`, `radiusPx`, `motion`, `iconSize`, `space`, `elevation`). The editor
 * styles most of its chrome in `apps/editor/src/styles/*.css`, which cannot import them, so this
 * table renames each step to a variable: `<group>-<key>` in kebab case (`fontSizes.sm` →
 * `--font-size-sm`, `radiusPx.row` → `--radius-row`, `motion.duration.fast` → `--motion-fast`).
 * `apps/editor/src/styles/base.css` declares exactly these values on `:root`, and
 * `apps/editor/test/cssTokens.test.ts` fails when the two disagree, so a sync from Tingly Box that
 * moves a step shows up as a test to update rather than a silent drift.
 *
 * Text roles give their line height (`textRole.caption.lineHeight` → `--line-height-caption`), so a rule
 * that sets a role's size can take the role's leading too; the z-index ladder (`Z_INDEX`) gives
 * `--z-<key>` for the editor's floating layers, the same numbers Tingly Box hands MUI.
 *
 * Only steps that are one value everywhere are here: responsive spacing (`space.page`, `space.card`)
 * and the MUI-only ladders stay in TypeScript. Colours are the theme tokens in
 * `@dc/editor-kit/theme`, not this table.
 */
import { elevation } from '@tingly/ui/theme/elevation';
import { fontSizes } from '@tingly/ui/theme/fonts';
import { iconSize } from '@tingly/ui/theme/iconSize';
import { motion } from '@tingly/ui/theme/motion';
import { radiusPx } from '@tingly/ui/theme/radius';
import { space } from '@tingly/ui/theme/space';
import { fontWeights, textRole } from '@tingly/ui/theme/text';
import { Z_INDEX } from '@tingly/ui/theme/zIndex';

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
/** Tingly Box writes text sizes in rem against a 16px root; the editor's CSS is in px. */
const px = (rem: string) => `${Number(rem.replace('rem', '')) * 16}px`;

const group = <T extends Record<string, unknown>>(prefix: string, table: T, value: (v: T[keyof T]) => string | null) =>
  Object.entries(table).flatMap(([k, v]) => {
    const out = value(v as T[keyof T]);
    return out === null ? [] : [[`--${prefix}-${kebab(k)}`, out] as const];
  });

/** Every scale variable and its value, in the order `base.css` declares them. */
export const CSS_SCALE: Readonly<Record<string, string>> = Object.fromEntries([
  ...group('font-size', fontSizes, (v) => (v.endsWith('rem') ? px(v) : null)),
  ...group('font-weight', fontWeights, (v) => String(v)),
  ...group('radius', radiusPx, (v) => `${v}px`),
  ...group('space', space, (v) => (typeof v === 'number' ? `${v * 8}px` : null)),
  ...group('motion', motion.duration, (v) => `${v}ms`),
  ['--ease-standard', motion.easing.standard],
  ...group('icon', iconSize, (v) => `${v}px`),
  ...group('elevation', elevation, (v) => v),
  ...group('line-height', textRole, (v) => ('lineHeight' in v ? String(v.lineHeight) : null)),
  ...group('z', Z_INDEX, (v) => String(v)),
]);
