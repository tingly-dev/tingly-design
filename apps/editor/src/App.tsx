import { useEffect, useState, type ComponentType } from 'react';
import type { ProjectCard, ProjectKind } from '@dc/core';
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
import { editorUrl, previewRoute, type PreviewRoute } from './preview';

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

/** The portal (no `?p=`), a kind preview, or a project's console; all share the conversation slot and the search dialog. */
export function App() {
  return (
    <ChatSlotsProvider>
      <Surface />
      <SearchHost />
    </ChatSlotsProvider>
  );
}

type HealthState = { settled: boolean; health: Health | null };

function Surface() {
  const params = new URLSearchParams(location.search);
  const project = params.get('p');
  const preview = previewRoute();
  const health = useServerHealth();
  // a second window opened for a two-screen presentation is the speaker's console, even when it
  // copied a preview address; everything else with preview=1 is a kind preview
  if (preview.active && params.get('presenter') !== '1') return <Preview route={preview} healthState={health} />;
  return project ? <Console project={project} healthState={health} /> : <Portal healthState={health} />;
}

/** The portal: the home page. It reads the server's capabilities, never a project's editor state. */
function Portal({ healthState }: { healthState: HealthState }) {
  const { settled, health } = healthState;
  useEffect(() => {
    if (settled) announceReady(health, 'portal');
  }, [settled, health]);
  return (
    <>
      {/* health is the portal's own fact: hand it down rather than let the launcher subscribe to the editor store */}
      <Launcher
        linksOn={health?.links !== false}
        projectsPath={health?.projectsPath ?? ''}
        projectsInRepo={!!health?.projectsInRepo}
        onOpenAiSettings={() => useStore.setState({ aiSettingsOpen: true })}
      />
      <Toasts />
    </>
  );
}

const kindName = (kind: ProjectKind): string => t(`launcher.kind.${kind}.name`);

/**
 * A kind preview: one kind's editor without the portal, at `?kind=<kind>&preview=1`. The address
 * may name a project (`&p=<name>`); without one the newest project of that kind is opened.
 * Nothing is created, and the window is read-only (`.design/suite-architecture.md` §2.3).
 */
function Preview({ route, healthState }: { route: PreviewRoute; healthState: HealthState }) {
  const { settled, health } = healthState;
  const [target, setTarget] = useState<string | null>(route.project);
  const [finding, setFinding] = useState(!route.project && !!route.kind);
  const [none, setNone] = useState(false);

  useEffect(() => {
    if (route.project || !route.kind) return;
    let alive = true;
    api.projects().then(
      (list) => {
        if (!alive) return;
        const pick = newestOf(list, route.kind!);
        setFinding(false);
        if (!pick) return setNone(true);
        // the address keeps naming it, so a reload opens the same project and "Edit" knows what to open
        const q = new URLSearchParams(location.search);
        q.set('p', pick.name);
        history.replaceState(history.state, '', `${location.pathname}?${q.toString()}`);
        setTarget(pick.name);
      },
      () => {
        if (!alive) return;
        setFinding(false);
        setNone(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [route.kind, route.project]);

  // a preview with no editor on screen (no project to open, a kind that does not exist, a project of
  // another kind) still says which surface it is; once a console mounts, that one announces
  const showingConsole = !!target;
  useEffect(() => {
    if (!settled || showingConsole || finding) return;
    announceReady(health, 'preview', route.kind ?? undefined);
  }, [settled, health, showingConsole, finding, route.kind]);

  if (!route.kind) {
    return (
      <PreviewNotice
        text={route.requested ? t('app.preview.unknownKind', { kind: route.requested }) : t('app.preview.noKind')}
      />
    );
  }
  if (none) return <PreviewNotice text={t('app.preview.none', { kind: kindName(route.kind) })} />;
  if (!target) return <Loading kind={route.kind} finding={finding} />;
  return <Console project={target} expectedKind={route.kind} healthState={healthState} surface="preview" />;
}

/** The project of `kind` that changed last: a preview with no project named opens something current. */
function newestOf(list: ProjectCard[], kind: ProjectKind): ProjectCard | undefined {
  return list
    .filter((p) => p.kind === kind)
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.name.localeCompare(b.name))[0];
}

/** The preview's own screen while it finds a project or before any of that kind exists. */
function PreviewNotice({ text }: { text: string }) {
  return (
    <div className="project-loading" data-preview-notice="">
      <div role="alert">
        <p>{text}</p>
        <a className="btn outline" href="?">
          {t('app.open.home')}
        </a>
      </div>
      <Toasts />
    </div>
  );
}

function Loading({ kind, finding }: { kind: ProjectKind; finding: boolean }) {
  return (
    <div className="project-loading" aria-busy="true" data-preview-loading="">
      <div className="slow">
        <p>{finding ? t('app.preview.finding', { kind: kindName(kind) }) : t('app.open.loading', { name: kindName(kind) })}</p>
      </div>
      <Toasts />
    </div>
  );
}

/** One project in the editor: the shared shell around whichever kind it holds. */
function Console({
  project,
  expectedKind,
  healthState,
  surface = 'console',
}: {
  project: string;
  expectedKind?: ProjectKind;
  healthState: HealthState;
  surface?: 'console' | 'preview';
}) {
  // a second window opened for a two-screen presentation: it is the speaker's console
  const presenter = new URLSearchParams(location.search).get('presenter') === '1';
  const loaded = useStore((s) => s.loaded);
  const kind = useStore((s) => s.kind);
  const [failed, setFailed] = useState<string | null>(null);
  // a preview declares its kind up front: a project of another kind is refused rather than drawn as its own
  const mismatch = !!expectedKind && loaded && kind !== expectedKind;
  const loader = loaded && !mismatch ? (presenter ? PRESENTER_LOADER : KIND_LOADERS[kind ?? 'design']) : null;
  const KindApp = useLoadedComponent(loader);
  const { settled, health } = healthState;

  // one ready per page load, once the server answered and the project's kind is known (or opening
  // failed): the host learns the surface and, when there is one, the kind
  useEffect(() => {
    if (presenter || !settled || (!loaded && !failed)) return;
    announceReady(health, surface, loaded ? kind ?? undefined : undefined);
  }, [presenter, settled, health, surface, loaded, kind, failed]);

  useEffect(() => {
    setFailed(null);
    // files first; the canvas opens its launch page and fits its boards once it is mounted (below)
    openProject(project).catch((e) => (useStore.getState().loaded ? toast((e as Error).message, 'error') : setFailed((e as Error).message)));
  }, [project]);

  // the presenter console handles its own keys and must not answer the editor's shortcuts; nor may an
  // editor that is not the kind the preview asked for
  useEffect(() => (presenter || mismatch ? undefined : installShortcuts()), [presenter, mismatch]);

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

  // a preview naming a kind this project does not hold says so, and the way out
  if (mismatch)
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
