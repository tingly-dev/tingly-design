import { useEffect, useState, type ComponentType } from 'react';
import type { ProjectKind } from '@dc/core';
import { api } from './api';
import { canvasOf, openProject, toast, useStore } from './store';
import { fitAll, focusBoard } from './components/canvas/view';
import { installShortcuts } from './shortcuts';
import { Canvas } from './components/canvas/Canvas';
import { CanvasTopBar, LeftBar, RightBar } from './components/canvas/Bars';
import { RightPanel } from './components/panel/RightPanel';
import { FilesPane } from './components/canvas/FilesPane';
import { PromptBar } from './components/PromptBar';
import { ContextMenu, FocusView, JournalPopover, MoveToBoardMenu, NoteFormatBar } from './components/Overlays';
import { SendToDialog } from './components/SendTo';
import { ExpandPanel } from './components/ContentForm';
import { SlidesApp } from './components/slides/SlidesApp';
import { PresenterConsole } from './components/slides/PresenterConsole';
import { DsApp } from './components/ds/DsApp';
import { DashApp } from './components/dash/DashApp';
import { DocsApp } from './components/docs/DocsApp';
import { MotionApp } from './components/motion/MotionApp';
import { Launcher } from './components/launcher/Launcher';
import { ChatPane, ChatSlotsProvider } from './components/ChatPane';
import { serverDefault } from './theme';
import { ConfirmHost } from './components/ConfirmDialog';
import { ShortcutsHost } from './components/Shortcuts';
import { SearchHost } from './components/Search';
import { VersionHistoryHost } from './components/VersionHistory';
import { announceReady } from './host';
import { serverLanguage, t } from './i18n';

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <>
      <ConfirmHost />
      <ShortcutsHost />
      <VersionHistoryHost />
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
            {t.action && (
              <button
                className="toast-act"
                onClick={() => {
                  t.action!.run();
                  useStore.setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) }));
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

/** The launcher, or a project in the editor that holds the conversation pane. */
export function App() {
  return (
    <ChatSlotsProvider>
      <Project />
      <SearchHost />
    </ChatSlotsProvider>
  );
}

function Project() {
  const params = new URLSearchParams(location.search);
  const project = params.get('p');
  // a second window opened for a two-screen presentation: it is the speaker's console
  const presenter = params.get('presenter') === '1';
  const loaded = useStore((s) => s.loaded);
  const kind = useStore((s) => s.kind);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    api.health().then(
      (health) => {
        useStore.setState({ health });
        serverDefault(health.theme);
        serverLanguage(health.lang);
        if (!presenter) announceReady(health);
      },
      () => {
        toast(t('errors.serverUnreachable'), 'error');
        if (!presenter) announceReady(null);
      },
    );
    if (!project) return;
    setFailed(null);
    openProject(project)
      .then(() => {
        requestAnimationFrame(() => {
          if (useStore.getState().kind !== 'design') return;
          const c = canvasOf(useStore.getState());
          if (c.pages.length) useStore.setState({ page: c.launch.page ?? c.pages[0].id });
          if (c.launch.view === 'focused' && c.launch.file) focusBoard(c.launch.file);
          else fitAll();
        });
      })
      // before the files arrive there is no editor to show a toast over: the page says it instead
      .catch((e) => (useStore.getState().loaded ? toast((e as Error).message, 'error') : setFailed((e as Error).message)));
    // the presenter console handles its own keys and must not answer the editor's shortcuts
    return presenter ? undefined : installShortcuts();
  }, [project, presenter]);

  if (!project)
    return (
      <>
        <Launcher />
        <Toasts />
      </>
    );
  // until the files say what kind of project this is, draw no editor: the canvas one would flash
  // in front of every other kind, and anything clicked in it is gone once the real one mounts
  if (!loaded)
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
  if (presenter) return <PresenterConsole />;
  const KindApp = KIND_APP[kind ?? 'design'];
  return <KindApp />;
}

/** The canvas editor: boards on a stage with the bars, the panel and the prompt. */
function CanvasApp() {
  const mode = useStore((s) => s.mode);
  const tool = useStore((s) => s.tool);
  const pane = useStore((s) => s.pane);
  const chatOpen = useStore((s) => s.chatOpen);
  return (
    <>
      <CanvasTopBar />
      <div className={`app ${mode}${chatOpen ? ' with-chat' : ''}`} data-tool={tool} data-mode={mode}>
        {chatOpen && mode === 'edit' && <ChatPane />}
        <main className="stage">
          <Canvas />
          <LeftBar />
          <RightBar />
          {mode === 'edit' && <PromptBar />}
          <JournalPopover />
        </main>
        {(pane === 'inspector' || pane === 'review') && mode === 'edit' && <RightPanel />}
        {pane === 'files' && mode === 'edit' && <FilesPane />}
        <ContextMenu />
        <SendToDialog />
        <MoveToBoardMenu />
        {mode === 'edit' && <ExpandPanel />}
        {mode === 'edit' && <NoteFormatBar />}
        <FocusView />
        <Toasts />
      </div>
    </>
  );
}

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

/** The editor each kind opens in: one entry per kind, so a kind added later fails to compile until it has one. */
const KIND_APP: Record<ProjectKind, ComponentType> = {
  design: CanvasApp,
  slides: withToasts(SlidesApp),
  'design-system': withToasts(DsApp),
  dashboard: withToasts(DashApp),
  docs: withToasts(DocsApp),
  motion: withToasts(MotionApp),
};
