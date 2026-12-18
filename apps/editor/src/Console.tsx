import { host } from './sdk/runtime';
import { useEffect, useState, type ComponentType } from 'react';
import type { ProjectKind } from '@dc/core';
import { canvasOf, openProject, toast, useStore } from './store';
import { initialPane, MAIN_PANE, needsCompactInspector } from './panes';
import { currentView, fitAll, focusBoard } from './components/canvas/view';
import { installShortcuts } from './shortcuts';
import { ChatSlotsProvider } from './components/ChatPane';
import { SendToDialog } from './components/SendTo';
import { Toasts } from './components/Toasts';
import { SearchHost } from './components/Search';
import { ShortcutsHost } from './components/Shortcuts';
import { VersionHistoryHost } from './components/VersionHistory';
import { AiSettingsHost } from './components/AiSettingsHost';
import { announceReady } from './host';
import { applyPageLink } from './pageLink';
import { t } from './i18n';
import { editorUrl } from './preview';
import { route } from './surface';
import { useLoadedComponent, type AnyChunk } from './useLoaded';
import { LoadFailed } from './components/LoadFailed';
import type { HealthState } from './serverHealth';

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
const KIND_CHUNKS: Record<ProjectKind, AnyChunk> = {
  design: { load: () => import('./components/canvas/CanvasApp'), pick: (m) => m.CanvasApp },
  slides: { load: () => import('./components/slides/SlidesApp'), pick: (m) => withToasts(m.SlidesApp) },
  'design-system': { load: () => import('./components/ds/DsApp'), pick: (m) => withToasts(m.DsApp) },
  dashboard: { load: () => import('./components/dash/DashApp'), pick: (m) => withToasts(m.DashApp) },
  docs: { load: () => import('./components/docs/DocsApp'), pick: (m) => withToasts(m.DocsApp) },
  motion: { load: () => import('./components/motion/MotionApp'), pick: (m) => withToasts(m.MotionApp) },
};

const PRESENTER_CHUNK: AnyChunk = {
  load: () => import('./components/slides/PresenterConsole'),
  pick: (m) => m.PresenterConsole,
};

const kindName = (kind: ProjectKind): string => t(`launcher.kind.${kind}.name`);

/** One project in the editor: the shared shell around whichever kind it holds. */
export interface ConsoleProps {
  project: string;
  expectedKind?: ProjectKind;
  healthState: HealthState;
  surface?: 'console' | 'preview';
}

export function Console({ project, expectedKind, healthState, surface = 'console' }: ConsoleProps) {
  // a second window opened for a two-screen presentation: it is the speaker's console
  const presenter = !host && new URLSearchParams(location.search).get('presenter') === '1';
  const loaded = useStore((s) => s.loaded);
  const kind = useStore((s) => s.kind);
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  // a preview declares its kind up front: a project of another kind is refused rather than drawn as its own
  const excluded = !host && loaded && !route.definition.kinds.includes(kind ?? 'design');
  const mismatch = !!expectedKind && loaded && kind !== expectedKind;
  const chunk = loaded && !excluded && !mismatch ? (presenter ? PRESENTER_CHUNK : KIND_CHUNKS[kind ?? 'design']) : null;
  const { Component: KindApp, failure: loadFailure, retry: retryLoad, loading } = useLoadedComponent(chunk);
  const { settled, health } = healthState;

  // the editor reads the server's capabilities from its store; the portal's probe handed them over
  useEffect(() => {
    if (health) useStore.setState({ health });
  }, [health]);

  // one ready per page load, once the server answered and the project's kind is known (or opening
  // failed): the host learns the surface and, when there is one, the kind
  useEffect(() => {
    if (host || presenter || !settled || (!loaded && !failed)) return;
    announceReady(health, surface, loaded ? kind ?? undefined : undefined);
  }, [presenter, settled, health, surface, loaded, kind, failed]);

  useEffect(() => {
    setFailed(null);
    // files first; the canvas opens its launch page and fits its boards once it is mounted (below)
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      openProject(project).catch((e: Error) => {
        if (!active) return;
        if (useStore.getState().loaded) toast(e.message, 'error');
        else setFailed(e.message);
      });
    });
    return () => { active = false; };
  }, [project, attempt]);

  useEffect(() => {
    if (!host || !kind || MAIN_PANE[kind] !== 'inspector') return;
    const { root } = host;
    const observer = new ResizeObserver(() => {
      const compactInspector = needsCompactInspector(kind, root.clientWidth);
      const state = useStore.getState();
      if (state.kind !== kind || state.compactInspector === compactInspector) return;
      // Only change the default on a breakpoint crossing, never on each resize.
      useStore.setState({ compactInspector, pane: state.pane === 'review' ? 'review' : compactInspector ? null : initialPane(kind) });
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [kind]);

  // an address naming one page (`?at=<file>`) shows that page once the kind's editor is up (.design/page-links.md)
  useEffect(() => {
    if (!KindApp || !kind || mismatch) return;
    return applyPageLink(kind);
  }, [KindApp, kind, mismatch]);

  // the canvas editor is loaded: restore the page the launch state asked for and fit the boards
  useEffect(() => {
    if (!KindApp || kind !== 'design' || mismatch) return;
    let unsubscribe: (() => void) | undefined;
    const frame = requestAnimationFrame(() => {
      if (useStore.getState().kind !== 'design') return;
      const c = canvasOf(useStore.getState());
      if (c.pages.length) useStore.setState({ page: c.launch.page ?? c.pages[0].id });
      const file = c.launch.view === 'focused' && c.launch.file;
      const fit = () => file ? focusBoard(file) : fitAll();
      fit();
      if (!host) return;
      // Keep the launch fit across host resizes only until the person pans or zooms.
      let fitted = currentView();
      unsubscribe = useStore.subscribe((s, prev) => {
        if (s.viewport === prev.viewport || currentView() !== fitted || !s.viewport.w || !s.viewport.h) return;
        fit();
        fitted = currentView();
      });
    });
    return () => { cancelAnimationFrame(frame); unsubscribe?.(); };
  }, [KindApp, kind, mismatch]);

  if (excluded) {
    return (
      <div className="project-loading" role="alert">
        <p>{t('app.open.excluded', { kind: kindName(kind ?? 'design') })}</p>
        <a className="btn outline" href="?">{t('app.open.home')}</a>
      </div>
    );
  }
  if (mismatch) {
    // a preview naming a kind this project does not hold says so, and the way out
    return (
      <div className="project-loading" data-preview-mismatch="">
        <div role="alert">
          <p>
            {t('app.preview.mismatch', {
              wanted: kindName(expectedKind!),
              actual: kind ? kindName(kind) : t('app.preview.notAProject'),
            })}
          </p>
          <div className="preview-actions">
            <a className="btn outline" href={editorUrl(project)}>
              {t('app.preview.open')}
            </a>
            <a className="btn ghost" href="?">
              {t('app.open.home')}
            </a>
          </div>
        </div>
        <Toasts />
      </div>
    );
  }
  if (loadFailure) return <LoadFailed failure={loadFailure} onRetry={retryLoad} />;
  if (!loaded || !KindApp) {
    // until the files say what kind of project this is, draw no editor: the canvas one would flash
    // in front of every other kind, and anything clicked in it is gone once the real one mounts
    return (
      <>
        <div className="project-loading" aria-busy={!failed && loading}>
          {failed ? (
            <div role="alert">
              <p>{t('app.open.failed', { error: failed })}</p>
              {host ? <button className="btn outline" onClick={() => retry(attempt + 1)}>{t('common.retry')}</button>
                : <a className="btn outline" href="?">{t('app.open.home')}</a>}
            </div>
          ) : (
            <div className="slow">
              <p>{t('app.open.loading', { name: project })}</p>
              {!host && <a className="btn ghost" href="?">{t('app.open.home')}</a>}
            </div>
          )}
        </div>
        <Toasts />
      </>
    );
  }
  return presenter ? <KindApp /> : <Workspace Editor={KindApp} />;
}

/** Only an active editor owns project shortcuts and dialog hosts. The optional
 * top bar is part of the kind's layout, not a condition for these services. */
function Workspace({ Editor }: { Editor: ComponentType }) {
  useEffect(installShortcuts, []);
  return (
    <ChatSlotsProvider>
      <Editor />
      <SearchHost />
      <ShortcutsHost />
      <VersionHistoryHost />
      <AiSettingsHost />
    </ChatSlotsProvider>
  );
}
