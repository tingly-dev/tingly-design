import { useEffect, useState, type ComponentType } from 'react';
import type { ProjectKind } from '@dc/core';
import { api, type Health } from './api';
import { canvasOf, openProject, toast, useStore } from './store';
import { fitAll, focusBoard } from './components/canvas/view';
import { installShortcuts } from './shortcuts';
import { Launcher } from './components/launcher/Launcher';
import { ChatSlotsProvider } from './components/ChatPane';
import { SendToDialog } from './components/SendTo';
import { Toasts } from './components/Toasts';
import { serverDefault } from './theme';
import { SearchHost } from './components/Search';
import { announceReady } from './host';
import { serverLanguage, t } from './i18n';

/** Another kind's editor, with the toasts every kind shows. */
const withToasts = (App: ComponentType) =>
  function KindShell() {
    return (
      <>
        <App />
        <SendToDialog />
        <Toasts />
      </>
    );
  };

/**
 * One loader per kind, so opening a kind fetches only its editor (`.design/suite-architecture.md`
 * §2.3) and the portal fetches none. The loader resolves before the editor mounts, which keeps the
 * mount timing the same as the first load rather than letting `React.lazy` resolve synchronously
 * from a warm module cache.
 */
const KIND_LOADERS: Record<ProjectKind, () => Promise<{ default: ComponentType }>> = {
  design: () => import('./components/canvas/CanvasApp').then((m) => ({ default: m.CanvasApp })),
  slides: () => import('./components/slides/SlidesApp').then((m) => ({ default: withToasts(m.SlidesApp) })),
  'design-system': () => import('./components/ds/DsApp').then((m) => ({ default: withToasts(m.DsApp) })),
  dashboard: () => import('./components/dash/DashApp').then((m) => ({ default: withToasts(m.DashApp) })),
  docs: () => import('./components/docs/DocsApp').then((m) => ({ default: withToasts(m.DocsApp) })),
  motion: () => import('./components/motion/MotionApp').then((m) => ({ default: withToasts(m.MotionApp) })),
};

const PRESENTER_LOADER = () => import('./components/slides/PresenterConsole').then((m) => ({ default: m.PresenterConsole }));

/** Load a component and return it once its chunk is here; null while it loads or when there is none. */
function useLoadedComponent(load: (() => Promise<{ default: ComponentType }>) | null): ComponentType | null {
  const [Comp, setComp] = useState<ComponentType | null>(null);
  useEffect(() => {
    setComp(null);
    if (!load) return;
    let alive = true;
    load().then(
      (m) => {
        if (alive) setComp(() => m.default);
      },
      () => {
        // a chunk that failed to load leaves the loading screen; a reload asks for it again
      },
    );
    return () => {
      alive = false;
    };
  }, [load]);
  return Comp;
}

/** The health probe every surface makes: theme and language defaults, and the health a ready reports. */
function useServerHealth(): { settled: boolean; health: Health | null } {
  const [result, setResult] = useState<{ settled: boolean; health: Health | null }>({ settled: false, health: null });
  useEffect(() => {
    api.health().then(
      (health) => {
        useStore.setState({ health });
        serverDefault(health.theme);
        serverLanguage(health.lang);
        setResult({ settled: true, health });
      },
      () => {
        toast(t('errors.serverUnreachable'), 'error');
        setResult({ settled: true, health: null });
      },
    );
  }, []);
  return result;
}

/** The portal (no `?p=`) or a project's console; both share the conversation slot and the search dialog. */
export function App() {
  return (
    <ChatSlotsProvider>
      <Surface />
      <SearchHost />
    </ChatSlotsProvider>
  );
}

function Surface() {
  const project = new URLSearchParams(location.search).get('p');
  return project ? <Console project={project} /> : <Portal />;
}

/** The portal: the home page. It reads the server's capabilities, never a project's editor state. */
function Portal() {
  const { settled, health } = useServerHealth();
  useEffect(() => {
    if (settled) announceReady(health, 'portal');
  }, [settled, health]);
  return (
    <>
      <Launcher />
      <Toasts />
    </>
  );
}

/** One project in the editor: the shared shell around whichever kind it holds. */
function Console({ project }: { project: string }) {
  // a second window opened for a two-screen presentation: it is the speaker's console
  const presenter = new URLSearchParams(location.search).get('presenter') === '1';
  const loaded = useStore((s) => s.loaded);
  const kind = useStore((s) => s.kind);
  const [failed, setFailed] = useState<string | null>(null);
  const loader = loaded ? (presenter ? PRESENTER_LOADER : KIND_LOADERS[kind ?? 'design']) : null;
  const KindApp = useLoadedComponent(loader);

  const { settled, health } = useServerHealth();

  // one ready per page load, once the server answered and the project's kind is known (or opening
  // failed): the host learns the console surface and, when there is one, the kind
  useEffect(() => {
    if (presenter || !settled || (!loaded && !failed)) return;
    announceReady(health, 'console', loaded ? kind ?? undefined : undefined);
  }, [presenter, settled, health, loaded, kind, failed]);

  useEffect(() => {
    setFailed(null);
    // files first; the canvas opens its launch page and fits its boards once it is mounted (below)
    openProject(project).catch((e) => (useStore.getState().loaded ? toast((e as Error).message, 'error') : setFailed((e as Error).message)));
    // the presenter console handles its own keys and must not answer the editor's shortcuts
    return presenter ? undefined : installShortcuts();
  }, [project, presenter]);

  // the canvas editor is loaded: restore the page the launch state asked for and fit the boards
  useEffect(() => {
    if (!KindApp || kind !== 'design') return;
    const frame = requestAnimationFrame(() => {
      if (useStore.getState().kind !== 'design') return;
      const c = canvasOf(useStore.getState());
      if (c.pages.length) useStore.setState({ page: c.launch.page ?? c.pages[0].id });
      if (c.launch.view === 'focused' && c.launch.file) focusBoard(c.launch.file);
      else fitAll();
    });
    return () => cancelAnimationFrame(frame);
  }, [KindApp, kind]);

  // until the files say what kind of project this is, draw no editor: the canvas one would flash
  // in front of every other kind, and anything clicked in it is gone once the real one mounts
  if (!loaded || !KindApp)
    return (
      <>
        <div className="project-loading" aria-busy={!failed}>
          {failed ? (
            <div role="alert">
              <p>{t('app.open.failed', { error: failed })}</p>
              <a className="btn outline" href="?">
                {t('app.open.home')}
              </a>
            </div>
          ) : (
            <div className="slow">
              <p>{t('app.open.loading', { name: project })}</p>
              <a className="btn ghost" href="?">
                {t('app.open.home')}
              </a>
            </div>
          )}
        </div>
        <Toasts />
      </>
    );
  return <KindApp />;
}
