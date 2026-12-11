// Ported from tingly-box frontend/packages/ui/src/theme/types.ts @ 3489a4dd9. Synced by packages/ui/scripts/sync-tingly-box.mjs; edit it in Tingly Box and run that again.
import type { PaletteOptions, ThemeOptions } from '@mui/material/styles';

export type ResolvedThemeMode = 'light' | 'dark' | 'claude' | 'ds';
export type ThemeMode = ResolvedThemeMode | 'system';

export interface DashboardTokenColors {
  main: string;
  gradient: string;
}

export interface DashboardColors {
  token: {
    input: DashboardTokenColors;
    output: DashboardTokenColors;
    cache: DashboardTokenColors;
  };
  chart: {
    grid: string;
    axis: string;
    tooltipBg: string;
    tooltipBorder: string;
  };
  statCard: {
    boxShadow: string;
    emptyIconBg: string;
  };
}

export interface ThemePalette extends PaletteOptions {
  dashboard: DashboardColors;
}

export interface ThemeConfig {
  palette: ThemePalette;
  components: ThemeOptions['components'];
}
