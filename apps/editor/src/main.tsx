import { createRoot } from 'react-dom/client';
// Tingly Box's bundled Latin typeface (see fontSans in @dc/ui theme/fonts.ts, synced from
// frontend/packages/ui/src/theme/fonts.ts): the composer and the rest of the chrome measure
// the same text as Tingly Box does instead of falling to whatever sans the OS has.
import '@fontsource-variable/inter/wght.css';
import { App } from './App';
import { ProjectImportResultHost } from './components/ProjectImportResult';
import { initLanguage } from './i18n';
import { initTheme } from './theme';
import { MuiProvider } from './ui/MuiProvider';
import { applySideWidths } from './sideWidth';
import { applyBandHeights } from './bandHeight';
import { route } from './surface';
import { hostAdapter } from './host';
import { installHeadless } from './headless';
import './styles.css';

if (route.definition.brand) document.title = route.definition.brand;
installHeadless();
initLanguage();
initTheme();
applySideWidths();
applyBandHeights();
hostAdapter.install();

// handy in devtools and for the end-to-end tests; loaded on demand so the portal's first chunk
// never pulls the editor store (a project's console is its own chunk)
if (import.meta.env.DEV && route.definition.mount !== 'portal')
  void import('./store').then((m) => {
    (window as unknown as { __dc: typeof m.useStore }).__dc = m.useStore;
  });

createRoot(document.getElementById('root')!).render(
  <MuiProvider>
    <App />
    <ProjectImportResultHost />
  </MuiProvider>,
);
