/**
 * The editor's MUI theme.
 *
 * The editor's own look is still the CSS-token layer in `theme.ts`: a preset (light,
 * dark, claude, ds — Tingly Box's palettes) or a host's custom palette, written as
 * `--*` custom properties on <html>. This module maps the resolved tokens onto a MUI
 * theme so new chrome can be built from MUI components and look like the rest of the
 * editor, following Tingly Box's `@tingly/ui` theme (tingly-box@3489a4dd9,
 * frontend/packages/ui/src/theme): one type scale, 6px radii for controls and 12px for
 * cards, a quiet focus ring, and the same density.
 *
 * Coexistence rule: MUI owns only the components that opt into it (`RequestBar` first);
 * nothing here resets or restyles the existing CSS. The provider injects MUI's emotion
 * styles before the editor's stylesheets, so a `styles/<area>.css` rule still wins.
 */
import { createTheme, type Theme } from '@mui/material/styles';
import { enUS, zhCN } from '@mui/material/locale';
import type { ResolvedTheme } from '../theme';

declare module '@mui/material/styles' {
  interface TypographyVariants {
    /** the editor's monospace stack (`--mono`), for commands and code in chrome */
    fontFamilyMono: string;
  }
  interface TypographyVariantsOptions {
    fontFamilyMono?: string;
  }
}

/** Tokens the MUI theme reads; a preset and a host's resolved theme both satisfy it. */
type Tokens = Pick<ResolvedTheme, 'scheme' | 'tokens'>;

/**
 * Editor token → MUI theme field:
 *
 * | editor token        | MUI field                                  |
 * |---------------------|--------------------------------------------|
 * | `canvas`            | `palette.background.default`               |
 * | `panel`             | `palette.background.paper`                 |
 * | `panel-2`           | `--panel-2` in component overrides         |
 * | `hover`             | `palette.action.hover`                     |
 * | `line`              | `palette.divider`                          |
 * | `line-2`            | `--line-2` in component overrides          |
 * | `ink`               | `palette.text.primary`                     |
 * | `ink-2`             | `--ink-2` in component overrides           |
 * | `muted`             | `palette.text.secondary`                   |
 * | `faint`             | `palette.text.disabled`                    |
 * | `accent`            | `palette.primary.main`                     |
 * | `accent-ink`        | `palette.primary.dark` (light) / `.light` (dark) |
 * | `accent-soft`       | `palette.action.selected`                  |
 * | `on-accent`         | `palette.primary.contrastText`             |
 * | `danger` / `ok` / `warn` | `palette.error` / `success` / `warning` |
 * | `float-shadow`      | menu and popover `boxShadow`               |
 * | `lift-shadow`       | dialog and card-lift `boxShadow`           |
 * | `ui`                | `typography.fontFamily`                    |
 * | `mono`              | `typography.fontFamilyMono`                |
 * | `r` (6px)           | `shape.borderRadius`                       |
 * | `r-float` (12px)    | Paper / Menu / Dialog overrides            |
 *
 * Type sizes are the editor's own steps (13 / 12.5 / 11.5 / 14.5), not MUI's 14px
 * scale, so a MUI button and a `.btn` are the same height and weight. `spacing: 4`
 * lets `sx` use the editor's 4 / 6 / 8 / 10 / 12 rhythm with whole numbers.
 */
export function buildMuiTheme(resolved: Tokens, language: 'en' | 'zh' = 'en'): Theme {
  const t = resolved.tokens;
  const dark = resolved.scheme === 'dark';
  const focusRing = `0 0 0 3px ${t['accent-soft']}`;
  const controlRadius = parseFloat(t.r) || 6;

  return createTheme(
    {
      palette: {
        mode: resolved.scheme,
        primary: {
          main: t.accent,
          dark: dark ? t.accent : t['accent-ink'],
          light: dark ? t['accent-ink'] : t.accent,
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
      },
      shape: { borderRadius: controlRadius },
      spacing: 4,
      typography: {
        fontFamily: t.ui,
        fontFamilyMono: t.mono,
        fontSize: 13,
        h1: { fontSize: '24px', lineHeight: 1.3, fontWeight: 600, color: t.ink },
        h2: { fontSize: '20px', lineHeight: 1.35, fontWeight: 600, color: t.ink },
        h3: { fontSize: '18px', lineHeight: 1.4, fontWeight: 600, color: t.ink },
        h4: { fontSize: '16px', lineHeight: 1.45, fontWeight: 600, color: t.ink },
        h5: { fontSize: '14.5px', lineHeight: 1.45, fontWeight: 600, color: t.ink },
        h6: { fontSize: '13.5px', lineHeight: 1.45, fontWeight: 600, color: t.ink },
        subtitle1: { fontSize: '13px', lineHeight: 1.5, fontWeight: 400, color: t.ink },
        subtitle2: { fontSize: '12px', lineHeight: 1.5, fontWeight: 500, color: t.muted },
        body1: { fontSize: '13px', lineHeight: 1.6, color: t.ink },
        body2: { fontSize: '12.5px', lineHeight: 1.55, color: t.ink },
        caption: { fontSize: '11.5px', lineHeight: 1.5, color: t.muted },
        button: { fontSize: '12.5px', fontWeight: 500, textTransform: 'none' },
        overline: { fontSize: '11px', lineHeight: 1.5, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: t.muted },
      },
      components: {
        // Native controls keep the editor's quiet surfaces; no elevation is drawn by MUI.
        MuiPaper: {
          styleOverrides: {
            root: { backgroundImage: 'none', backgroundColor: t.panel },
            rounded: { borderRadius: 12 },
          },
        },
        MuiButton: {
          defaultProps: { disableElevation: true },
          styleOverrides: {
            root: {
              minHeight: 28,
              padding: '2px 10px',
              borderRadius: controlRadius,
              fontWeight: 500,
              fontSize: '12.5px',
              textTransform: 'none',
              boxShadow: 'none',
              '&:hover': { boxShadow: 'none' },
              '&.Mui-focusVisible': { boxShadow: focusRing },
            },
            sizeSmall: { minHeight: 24, padding: '0 8px', fontSize: '12px' },
            outlined: { borderColor: t.line, color: t['ink-2'], '&:hover': { borderColor: t['line-2'], backgroundColor: t.hover } },
          },
        },
        MuiIconButton: {
          styleOverrides: {
            root: {
              borderRadius: controlRadius,
              color: t['ink-2'],
              '&.Mui-focusVisible': { backgroundColor: t.hover, boxShadow: focusRing },
              '&:hover': { backgroundColor: t.hover },
            },
            sizeSmall: { padding: 4, width: 28, height: 28 },
          },
        },
        MuiTooltip: {
          styleOverrides: {
            tooltip: {
              backgroundColor: t.ink,
              color: t.panel,
              borderRadius: controlRadius,
              padding: '4px 8px',
              fontSize: '11.5px',
              lineHeight: 1.5,
              boxShadow: t['lift-shadow'],
            },
            arrow: { color: t.ink },
          },
        },
        MuiMenu: {
          styleOverrides: {
            paper: { borderRadius: 12, boxShadow: t['lift-shadow'], backgroundColor: t.panel, padding: 4 },
            list: { padding: 0 },
          },
        },
        MuiMenuItem: {
          styleOverrides: {
            root: {
              minHeight: 30,
              padding: '4px 10px',
              borderRadius: controlRadius,
              fontSize: '12.5px',
              gap: 8,
              '&:hover': { backgroundColor: t.hover },
              '&.Mui-selected': { backgroundColor: t['accent-soft'], color: t['accent-ink'] },
              '&.Mui-selected:hover': { backgroundColor: t['accent-soft'] },
              '&.Mui-focusVisible': { backgroundColor: t.hover, boxShadow: focusRing },
            },
          },
        },
        MuiInputBase: {
          styleOverrides: {
            root: { color: t.ink, fontSize: '13px' },
            input: {
              color: t.ink,
              '&::placeholder': { color: t.faint, opacity: 1 },
            },
          },
        },
        MuiDivider: { styleOverrides: { root: { borderColor: t.line } } },
        MuiChip: {
          styleOverrides: {
            root: { height: 26, borderRadius: 999, fontSize: '12px', fontWeight: 500 },
          },
        },
      },
    },
    language === 'zh' ? zhCN : enUS,
  );
}
