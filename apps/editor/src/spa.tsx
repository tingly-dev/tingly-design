/**
 * The standalone editor: routing, appearance, the protocol-2 adapter and the headless export API, around the
 * same editor the React SDK mounts. Built as a private entry of the SDK's library build (`vite.sdk.config.ts`), so
 * the standalone page and the SDK share every chunk; `editor/index.html` loads it as `sdk/spa.js` with React from
 * an import map, and its own stylesheet. In development `main.tsx` imports it after the styles.
 */
import { createRoot } from 'react-dom/client';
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
