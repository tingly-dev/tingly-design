/**
 * The editor's MUI theme: Tingly Box's, copied rather than imitated.
 *
 * The composer is a port of Tingly Box's `Composer.tsx`, and it is drawn by the same
 * MUI theme it is drawn by there (tingly-box@3489a4dd9, frontend/packages/ui/src/theme):
 * `base.ts` (one type scale, `shape.borderRadius` 8), `components/factory.ts` (every
 * component override, written once per theme), and the per-preset palette + `ThemeTokens`
 * tables `scripts/sync-tingly-box-theme.mjs` copies into `../tingly-box/`. Nothing here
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
import { createTheme, type PaletteOptions, type Theme } from '@mui/material/styles';
import { enUS, zhCN } from '@mui/material/locale';
import type { ResolvedTheme, Tokens } from '../theme';
import { baseComponents, baseShape, baseTypography } from '../tingly-box/base';
import { createComponents } from '../tingly-box/components/factory';
import type { ThemePalette } from '../tingly-box/types';
import type { ThemeTokens } from '../tingly-box/tokens';
import { claudePalette, claudeTokens } from '../tingly-box/palettes/claude';
import { darkPalette, darkTokens } from '../tingly-box/palettes/dark';
import { dsPalette, dsTokens } from '../tingly-box/palettes/ds';
import { lightPalette, lightTokens } from '../tingly-box/palettes/light';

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
const PRESETS: Record<PresetId, { palette: ThemePalette; tokens: ThemeTokens }> = {
  light: { palette: lightPalette, tokens: lightTokens },
  dark: { palette: darkPalette, tokens: darkTokens },
  claude: { palette: claudePalette, tokens: claudeTokens },
  ds: { palette: dsPalette, tokens: dsTokens },
};

/** A host's custom tokens as an MUI palette: same fields, same meanings, no alpha to lose. */
function paletteOf(t: Tokens, scheme: ResolvedTheme['scheme']): ThemePalette {
  return {
    mode: scheme,
    primary: {
      main: t.accent,
      dark: scheme === 'dark' ? t.accent : t['accent-ink'],
      light: scheme === 'dark' ? t['accent-ink'] : t.accent,
      contrastText: t['on-accent'],
    },
    secondary: { main: t.muted, contrastText: t['on-accent'] },
    error: { main: t.danger },
    success: { main: t.ok },
    warning: { main: t.warn },
    info: { main: t.accent },
    background: { default: t.canvas, paper: t.panel },
    text: { primary: t.ink, secondary: t.muted, disabled: t.faint },
    divider: t.line,
    action: {
      hover: t.hover,
      selected: t['accent-soft'],
      disabled: t.faint,
      disabledBackground: t['panel-2'],
      focus: t['accent-soft'],
    },
  };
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
      components: baseComponents,
    },
    { components: createComponents(tokens) },
    language === 'zh' ? zhCN : enUS,
  );
}
