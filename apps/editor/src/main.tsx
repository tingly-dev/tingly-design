import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ProjectImportResultHost } from './components/ProjectImportResult';
import { AiSettingsHost } from './components/AiSettings';
import { useStore } from './store';
import { initLanguage } from './i18n';
import { initTheme } from './theme';
import { MuiProvider } from './ui/MuiProvider';
import { applySideWidths } from './sideWidth';
import { applyBandHeights } from './bandHeight';
import { hostAdapter } from './host';
import './headless';
import './styles.css';

initLanguage();
initTheme();
applySideWidths();
applyBandHeights();
hostAdapter.install();

// handy in devtools and for the end-to-end tests
if (import.meta.env.DEV) (window as unknown as { __dc: typeof useStore }).__dc = useStore;

createRoot(document.getElementById('root')!).render(
  <MuiProvider>
    <App />
    <AiSettingsHost />
    <ProjectImportResultHost />
  </MuiProvider>,
);
