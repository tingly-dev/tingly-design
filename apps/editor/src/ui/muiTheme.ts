/**
 * The editor's MUI theme: Tingly Box's, copied rather than imitated.
 *
 * The composer is a port of Tingly Box's `Composer.tsx`, and it is drawn by the same
 * MUI theme it is drawn by there (tingly-box frontend/packages/ui/src/theme, at the commit in
 * packages/ui/SOURCE.json):
 * `base.ts` (one type scale, `shape.borderRadius` 8), `components/factory.ts` (every
 * component override, written once per theme), and the per-preset palette + `ThemeTokens`
 * tables `packages/ui/scripts/sync-tingly-box.mjs` copies into `@dc/ui/theme/`, plus its z-index
 * ladder and the ds preset's extra component styles. Nothing here
 * re-invents a size, radius or shadow: if Tingly Box changes one, re-running the sync
 * script and this file's three imports is the whole update.
 *
 * The editor's own look is still the CSS-token layer in `theme.ts` (presets or a host's
 * palette written as `--*` custom properties). This module reads the same resolved theme
 * and builds the MUI counterpart. A preset uses its own palette and token table, so colours
 * with alpha (`action.selected`, the focus ring) stay the values Tingly Box measured. A
 * host's custom theme has tokens only, so a palette and token table are synthesised from
 * them, keeping the same geometry.
 *
 * Coexistence rule: MUI owns only the components that opt into it (the request bar and its
 * attachment chips); nothing here resets or restyles the existing CSS. The provider injects
 * MUI's emotion styles before the editor's stylesheets, so a `styles/<area>.css` rule still
 * wins — the composer therefore carries no competing rules in those files.
 */
import { createTheme, type PaletteOptions, type Theme, type ThemeOptions } from '@mui/material/styles';
import { enUS, zhCN } from '@mui/material/locale';
import type { ResolvedTheme, Tokens } from '../theme';
import { baseComponents, baseShape, baseTypography } from '@tingly/ui/theme/base';
import { createComponents } from '@tingly/ui/theme/components/factory';
import { dsExtraComponents } from '@tingly/ui/theme/components/ds';
import { muiZIndex } from '@tingly/ui/theme/zIndex';
import type { ThemePalette } from '@tingly/ui/theme/types';
import type { ThemeTokens } from '@tingly/ui/theme/tokens';
import { claudePalette, claudeTokens } from '@tingly/ui/theme/palettes/claude';
import { darkPalette, darkTokens } from '@tingly/ui/theme/palettes/dark';
import { dsPalette, dsTokens } from '@tingly/ui/theme/palettes/ds';
import { lightPalette, lightTokens } from '@tingly/ui/theme/palettes/light';

declare module '@mui/material/styles' {
  interface TypographyVariants {
    /** the editor's monospace stack (`--mono`), for commands and code in chrome */
    fontFamilyMono: string;
  }
  interface TypographyVariantsOptions {
    fontFamilyMono?: string;
  }
}

type PresetId = Exclude<ResolvedTheme['id'], 'custom'>;

/** Tingly Box's own palette + token table per preset: the same pair its theme registry holds. */
const PRESETS: Record<PresetId, { palette: ThemePalette; tokens: ThemeTokens; extras?: ThemeOptions['components'] }> = {
  light: { palette: lightPalette, tokens: lightTokens },
  dark: { palette: darkPalette, tokens: darkTokens },
  claude: { palette: claudePalette, tokens: claudeTokens },
  ds: { palette: dsPalette, tokens: dsTokens, extras: dsExtraComponents },
};

/**
 * MUI's colour math (`lighten`, `darken`, `alpha`) only parses hex, rgb(), hsl() and color().
 * The editor derives some tokens as `color-mix(in srgb, …)`, so a custom theme would make
 * `createTheme` throw while augmenting the palette. Resolve exactly those to the hex they come
 * to; every other value is already a colour MUI can read.
 */
function solid(v: string): string {
  const m = v.match(/^color-mix\(in srgb, (#[0-9a-f]{6}) ([\d.]+)%, (#[0-9a-f]{6})\)$/i);
  if (!m) return v;
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = rgb(m[1]);
  const b = rgb(m[3]);
  const w = Number(m[2]) / 100;
  return '#' + a.map((x, i) => Math.round(x * w + b[i] * (1 - w)).toString(16).padStart(2, '0')).join('');
}

/** A host's custom tokens as an MUI palette: same fields, same meanings, no alpha to lose. */
function paletteOf(t: Tokens, scheme: ResolvedTheme['scheme']): ThemePalette {
  // the theme's own dashboard colour roles are not part of MUI's palette; the editor reads them nowhere
  return {
    mode: scheme,
    primary: {
      main: solid(t.accent),
      dark: solid(scheme === 'dark' ? t.accent : t['accent-ink']),
      light: solid(scheme === 'dark' ? t['accent-ink'] : t.accent),
      contrastText: solid(t['on-accent']),
    },
    secondary: { main: solid(t.muted), contrastText: solid(t['on-accent']) },
    error: { main: solid(t.danger) },
    success: { main: solid(t.ok) },
    warning: { main: solid(t.warn) },
    info: { main: solid(t.accent) },
    background: { default: solid(t.canvas), paper: solid(t.panel) },
    text: { primary: solid(t.ink), secondary: solid(t.muted), disabled: solid(t.faint) },
    divider: solid(t.line),
    action: {
      hover: solid(t.hover),
      selected: solid(t['accent-soft']),
      disabled: solid(t.faint),
      disabledBackground: solid(t['panel-2']),
      focus: solid(t['accent-soft']),
    },
  } as ThemePalette;
}

/** The component colour table for a host's custom palette, filled from the editor's tokens. */
function tokensOf(t: Tokens): ThemeTokens {
  return {
    accent: t.accent,
    text: t.ink,
    textMuted: t.muted,
    textHelper: t.muted,
    placeholder: t.faint,
    error: t.danger,
    surface: {
      card: t.panel,
      appBar: t.panel,
      menu: t.panel,
      popover: t.panel,
      dialog: t.panel,
      tooltip: t.panel,
    },
    border: { card: t.line, chrome: t.line, menu: t.line, tooltip: t.line, divider: t.line },
    shadow: { menu: t['float-shadow'], tooltip: t['float-shadow'] },
    input: {
      bg: 'transparent',
      border: t['line-2'],
      hoverBorder: t.muted,
      disabledBorder: t.line,
      filledBg: t.hover,
      filledHoverBg: t.hover,
      filledFocusBg: t.hover,
    },
    button: {
      outlinedBorder: t['line-2'],
      outlinedText: t['ink-2'],
      outlinedHoverBorder: t.muted,
      outlinedHoverBg: t.hover,
    },
    menuItem: { hover: t.hover, selected: t['accent-soft'], selectedHover: t['accent-soft'] },
  };
}

/** Build the MUI theme for a resolved editor theme; `language` localises MUI's own text. */
export function buildMuiTheme(resolved: ResolvedTheme, language: 'en' | 'zh' = 'en'): Theme {
  const preset = resolved.id === 'custom' ? null : PRESETS[resolved.id];
  const palette = preset?.palette ?? paletteOf(resolved.tokens, resolved.scheme);
  const tokens = preset?.tokens ?? tokensOf(resolved.tokens);
  const text = palette.text!;

  // createTheme deep-merges its extra arguments in order, so the shared overrides add to
  // the component one per style key instead of replacing a whole component block.
  return createTheme(
    {
      palette: palette as PaletteOptions,
      typography: {
        ...baseTypography(text.primary!, text.secondary!, text.disabled!),
        fontFamilyMono: resolved.tokens.mono,
      },
      shape: baseShape,
      zIndex: muiZIndex,
      components: baseComponents,
    },
    { components: createComponents(tokens) },
    { components: preset?.extras ?? {} },
    language === 'zh' ? zhCN : enUS,
  );
}
