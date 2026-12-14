import { useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyledEngineProvider } from '@mui/material/styles';
import { ThemeProvider } from '@mui/material/styles';
import { currentTheme, onTheme, PRESETS } from '../theme';
import { portalContainer } from '../sdk/runtime';
import { buildMuiTheme } from './muiTheme';

/**
 * The one MUI theme around the editor, kept in step with the editor's own presets
 * (the appearance menu, a host's postMessage and `?theme=` all end in `theme.ts`).
 *
 * `StyledEngineProvider injectFirst` puts MUI's emotion styles before `styles.css`,
 * so the existing per-area CSS still wins where both may touch the same element; a
 * MUI component is styled by this theme and by nothing else.
 */
export function MuiProvider({ children, embedded, container }: { children: ReactNode; embedded?: boolean; container?: HTMLElement }) {
  // `theme.ts` replaces the resolved object on every change, so its identity is the snapshot.
  const resolved = useSyncExternalStore(onTheme, () => currentTheme()?.theme ?? null, () => null);
  const { i18n } = useTranslation();
  const language = i18n.language === 'zh' ? 'zh' : 'en';
  // before the first theme is applied, the light preset (the same fallback the CSS tokens start from)
  const light = PRESETS.light;
  const theme = useMemo(() => {
    const value = buildMuiTheme(resolved ?? { id: 'light', mode: 'light', name: light.id, scheme: light.scheme, tokens: light.tokens }, language);
    if (embedded) {
      const components = value.components ??= {};
      for (const key of ['MuiModal', 'MuiDialog', 'MuiMenu', 'MuiPopover', 'MuiPopper'] as const) {
        const component = components[key] ??= {};
        component.defaultProps = { ...component.defaultProps, container: container ?? portalContainer,
          ...(key !== 'MuiPopper' && { disableScrollLock: true }) };
      }
    }
    return value;
  }, [resolved, language, light, embedded, container]);
  return (
    <StyledEngineProvider injectFirst>
      <ThemeProvider theme={theme}>{children}</ThemeProvider>
    </StyledEngineProvider>
  );
}
