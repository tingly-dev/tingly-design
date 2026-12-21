import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import type { ProjectCard, ProjectKind } from '@dc/core';
import { Launcher, type PortalDeps } from '@dc/portal';
import { api } from './api';
import { Toasts } from './components/Toasts';
import { toast } from './toasts';
import { LoadFailed } from './components/LoadFailed';
import { AiSettings } from './components/AiSettings';
import { ImportDialog } from './components/ImportDialog';
import { NewDialog, OpenFolderDialog } from './components/launcher/NewDialog';
import { Preview as ProjectPreview } from './components/launcher/Preview';
import { showPptxResult } from './components/ProjectImportResult';
import { announceReady, goTo, hostAdapter } from './host';
import { t } from './i18n';
import { route, type PreviewRoute } from './surface';
import { useLoadedComponent, type Chunk } from './useLoaded';
import { useServerHealth, type HealthProbe, type HealthState } from './serverHealth';
import type { ConsoleProps } from './Console';
import { pickMarkdownFile, type MarkdownSource } from './markdownFile';

/**
 * A Markdown file picked in the browser (the launcher's Open a Markdown file…): the server never has it, so it is the
 * light page over the same editor, not a doc (`tingly-design open <file.md>` makes a full doc). A chunk of its own.
 */
const MarkdownFileApp = lazy(() => import('./components/markdownFile/MarkdownFileApp').then((m) => ({ default: m.MarkdownFileApp })));

function MarkdownFile({ source }: { source: MarkdownSource }) {
  const readOnly = new URLSearchParams(location.search).get('readonly') === '1';
  return (
    <>
      <Suspense fallback={<div className="project-loading" aria-busy="true" />}>
        <MarkdownFileApp source={source} readOnly={readOnly} />
      </Suspense>
      <Toasts />
    </>
  );
}


/** The console chunk: the editor and everything that belongs to a project, fetched only when one opens. */
const CONSOLE_CHUNK: Chunk<{ SpaEditor: ComponentType<ConsoleProps> }, ConsoleProps> = {
  load: () => import('./sdk/react'),
  pick: (module) => module.SpaEditor,
};

/**
 * The portal (no `?p=`), a kind preview, or a project's console. The portal draws from its own facts
 * and the toast queue; a project's console is a separate chunk, so none of the editor store is in
 * the portal's module graph (`.design/suite-architecture.md` §1.2).
 */
export function App() {
  return <Surface />;
}

function Surface() {
  const { definition, project } = route;
  const health = useServerHealth(definition);
  const Frame = route.Frame;
  if (!health.settled) return <Toasts />;
  if (!health.health) return (
    <div className="project-loading" role="alert">
      <p>{t('errors.serverUnreachable')}</p>
      <button className="btn outline" onClick={() => location.reload()}>{t('common.retry')}</button>
    </div>
  );
  const content = {
    portal: <Portal healthState={health} />,
    console: <ConsoleRoute project={project!} healthState={health} />,
    preview: <Preview route={route} healthState={health} />,
  }[definition.mount];
  return Frame ? <Frame definition={definition} host={hostAdapter} health={health.health}>{content}</Frame> : content;
}

/** The portal: the home page. It reads the server's capabilities, never a project's editor state. */
function Portal({ healthState }: { healthState: HealthProbe }) {
  const { settled, health, setHealth } = healthState;
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [file, setFile] = useState<MarkdownSource | null>(null);
  useEffect(() => {
    if (settled) announceReady(health, 'portal');
  }, [settled, health]);
  if (file) return <MarkdownFile source={file} />;
  // health is the portal's own fact: hand it down rather than let the launcher subscribe to the editor store.
  // The editor keeps the kind-specific pieces (previews, New, material import) and passes them in.
  const deps: PortalDeps = {
    api,
    capabilities: health?.backendCapabilities,
    legacyDuplicate: health?.duplicateProject,
    linksOn: health?.backendCapabilities === undefined && health?.links !== false,
    projectsPath: health?.projectsPath ?? '',
    projectsInRepo: !!health?.projectsInRepo,
    onOpenAiSettings: () => setAiSettingsOpen(true),
    openProject: goTo,
    renderPreview: (project, width) => <ProjectPreview p={project.preview} project={project.name} width={width} />,
    NewProjectDialog: NewDialog,
    OpenFolderDialog,
    ImportMaterialDialog: ImportDialog,
    showPptxResult,
    onOpenMarkdownFile: () => void pickMarkdownFile().then((s) => s && setFile(s), (e) => toast((e as Error).message, 'error')),
  };
  return (
    <>
      <Launcher deps={deps} />
      {aiSettingsOpen && <AiSettings onClose={() => setAiSettingsOpen(false)} onSaved={setHealth} />}
      <Toasts />
    </>
  );
}

const kindName = (kind: ProjectKind): string => t(`launcher.kind.${kind}.name`);

/** The console of one project, fetched on first use; until its chunk is here, the project's loading screen. */
function ConsoleRoute({
  project,
  expectedKind,
  healthState,
  surface,
}: {
  project: string;
  expectedKind?: ProjectKind;
  healthState: HealthState;
  surface?: 'console' | 'preview';
}) {
  const { Component: Console, failure, retry, loading } = useLoadedComponent(CONSOLE_CHUNK);
  if (!Console) {
    if (failure) return <LoadFailed failure={failure} onRetry={retry} />;
    return (
      <div className="project-loading" aria-busy={loading}>
        <div className="slow">
          <p>{t('app.open.loading', { name: project })}</p>
        </div>
        <Toasts />
      </div>
    );
  }
  return <Console project={project} expectedKind={expectedKind} healthState={healthState} surface={surface} />;
}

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
  const showingConsole = !!target && !route.excluded;
  useEffect(() => {
    if (!settled || showingConsole || finding) return;
    announceReady(health, 'preview', route.kind ?? undefined);
  }, [settled, health, showingConsole, finding, route.kind]);

  if (route.excluded) return <PreviewNotice text={t('app.open.excluded', { kind: route.requested })} />;
  if (!route.kind) {
    return (
      <PreviewNotice
        text={route.requested ? t('app.preview.unknownKind', { kind: route.requested }) : t('app.preview.noKind')}
      />
    );
  }
  if (none) return <PreviewNotice text={t('app.preview.none', { kind: kindName(route.kind) })} />;
  if (!target) return <Loading kind={route.kind} finding={finding} />;
  return <ConsoleRoute project={target} expectedKind={route.kind} healthState={healthState} surface="preview" />;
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
