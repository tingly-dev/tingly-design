import { host } from './sdk/runtime';
import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import type { ProjectKind } from '@dc/core';
import { canvasOf, openProject, toast, useStore } from './store';
import { fitAll, focusBoard } from './components/canvas/view';
import { installShortcuts } from './shortcuts';
import { ChatSlotsProvider } from './components/ChatPane';
import { SendToDialog } from './components/SendTo';
import { Toasts } from './components/Toasts';
import { SearchHost } from './components/Search';
import { ShortcutsHost } from './components/Shortcuts';
import { VersionHistoryHost } from './components/VersionHistory';
import { AiSettingsHost } from './components/AiSettingsHost';
import { announceReady } from './host';
import { t } from './i18n';
import { editorUrl } from './preview';
import { route } from './surface';
import { useLoadedComponent } from './useLoaded';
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
const KIND_LOADERS: Record<ProjectKind, () => Promise<{ default: ComponentType }>> = {
  design: () => import('./components/canvas/CanvasApp').then((m) => ({ default: m.CanvasApp })),
  slides: () => import('./components/slides/SlidesApp').then((m) => ({ default: withToasts(m.SlidesApp) })),
  'design-system': () => import('./components/ds/DsApp').then((m) => ({ default: withToasts(m.DsApp) })),
  dashboard: () => import('./components/dash/DashApp').then((m) => ({ default: withToasts(m.DashApp) })),
  docs: () => import('./components/docs/DocsApp').then((m) => ({ default: withToasts(m.DocsApp) })),
  motion: () => import('./components/motion/MotionApp').then((m) => ({ default: withToasts(m.MotionApp) })),
};

const PRESENTER_LOADER = () => import('./components/slides/PresenterConsole').then((m) => ({ default: m.PresenterConsole }));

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
  const [failed, setFailed] = useState<string | null>(null);
  // a preview declares its kind up front: a project of another kind is refused rather than drawn as its own
  const excluded = !host && loaded && !route.definition.kinds.includes(kind ?? 'design');
  const mismatch = !!expectedKind && loaded && kind !== expectedKind;
  const loader = loaded && !excluded && !mismatch ? (presenter ? PRESENTER_LOADER : KIND_LOADERS[kind ?? 'design']) : null;
  const KindApp = useLoadedComponent(loader);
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
  }, [project]);

  // the presenter console handles its own keys and must not answer the editor's shortcuts; nor may an
  // editor that is not the kind the preview asked for
  useEffect(() => (presenter || excluded || mismatch ? undefined : installShortcuts()), [presenter, excluded, mismatch]);

  // the canvas editor is loaded: restore the page the launch state asked for and fit the boards
  useEffect(() => {
    if (!KindApp || kind !== 'design' || mismatch) return;
    const frame = requestAnimationFrame(() => {
      if (useStore.getState().kind !== 'design') return;
      const c = canvasOf(useStore.getState());
      if (c.pages.length) useStore.setState({ page: c.launch.page ?? c.pages[0].id });
      if (c.launch.view === 'focused' && c.launch.file) focusBoard(c.launch.file);
      else fitAll();
    });
    return () => cancelAnimationFrame(frame);
  }, [KindApp, kind, mismatch]);

  let body: ReactNode;
  if (excluded) {
    body = (
      <div className="project-loading" role="alert">
        <p>{t('app.open.excluded', { kind: kindName(kind ?? 'design') })}</p>
        <a className="btn outline" href={host ? undefined : "?"} onClick={host ? () => host?.navigate(null) : undefined}>{t('app.open.home')}</a>
      </div>
    );
  } else if (mismatch) {
    // a preview naming a kind this project does not hold says so, and the way out
    body = (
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
            <a className="btn ghost" href={host ? undefined : "?"} onClick={host ? () => host?.navigate(null) : undefined}>
              {t('app.open.home')}
            </a>
          </div>
        </div>
        <Toasts />
      </div>
    );
  } else if (!loaded || !KindApp) {
    // until the files say what kind of project this is, draw no editor: the canvas one would flash
    // in front of every other kind, and anything clicked in it is gone once the real one mounts
    body = (
      <>
        <div className="project-loading" aria-busy={!failed}>
          {failed ? (
            <div role="alert">
              <p>{t('app.open.failed', { error: failed })}</p>
              <a className="btn outline" href={host ? undefined : "?"} onClick={host ? () => host?.navigate(null) : undefined}>
                {t('app.open.home')}
              </a>
            </div>
          ) : (
            <div className="slow">
              <p>{t('app.open.loading', { name: project })}</p>
              <a className="btn ghost" href={host ? undefined : "?"} onClick={host ? () => host?.navigate(null) : undefined}>
                {t('app.open.home')}
              </a>
            </div>
          )}
        </div>
        <Toasts />
      </>
    );
  } else {
    body = <KindApp />;
  }
  // the shell every kind shares: the conversation slot, search, the shortcuts and version dialogs,
  // and the AI settings the project menu and the prompt bar open
  return (
    <ChatSlotsProvider>
      {body}
      <SearchHost />
      <ShortcutsHost />
      <VersionHistoryHost />
      <AiSettingsHost />
    </ChatSlotsProvider>
  );
}
