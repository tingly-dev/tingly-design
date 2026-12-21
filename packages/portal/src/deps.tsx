import { createContext, useContext, useMemo, type ComponentType, type ReactNode } from 'react';
import { backendSupports, projectActions, type BackendCapabilities, type ApiClient, type ProjectCard, type ProjectKind } from '@dc/core';
import type { Picked } from '@dc/editor-kit/importer';
import { createProjectArchive, type ShowPptxResult } from '@dc/editor-kit/projectArchive';
import { rememberOpen } from './recent';

/** The New project dialog's questions; the editor implements it (`.design/portal-package.md`). */
export interface NewProjectDialogProps {
  initial: ProjectKind;
  taken: Set<string>;
  onClose: () => void;
  at?: string;
  under?: { name: string; path?: string; title: string };
  linksOn: boolean;
  projectsPath: string;
  projectsInRepo: boolean;
}

/** The Open a folder dialog; the editor implements it. */
export interface OpenFolderDialogProps {
  onClose: () => void;
  onCreateHere: (path: string) => void;
  onOpened: () => void;
}

/** The HTML/SVG material import dialog; the editor implements it. */
export interface ImportMaterialDialogProps {
  initial?: Picked;
  taken: Set<string>;
  onClose: () => void;
  onDone: (name: string) => void;
}

/**
 * Everything the portal needs from its surface. The editor passes this window's api client,
 * kind previews and dialogs; the portal package never imports the editor or its store.
 */
export interface PortalDeps {
  capabilities?: BackendCapabilities;
  legacyDuplicate?: boolean;
  // Only project management and the archive workflow, not the editor's full API.
  api: Pick<ApiClient,
    'projects' | 'trash' | 'closeFolder' | 'openFolder' | 'patchProject' | 'unlink' | 'link' |
    'duplicateProject' | 'trashProject' | 'restoreTrashed' | 'purgeTrashed'
  > & Parameters<typeof createProjectArchive>[0];
  /** the host allows a folder outside the projects folder (the server's `links`) */
  linksOn: boolean;
  /** the projects folder, for the New dialog's location field */
  projectsPath: string;
  /** the projects folder is itself inside a git repository */
  projectsInRepo: boolean;
  /** open the AI model settings dialog, which the shell mounts once for every surface */
  onOpenAiSettings: () => void;
  /** go to a project, replacing the launcher (the editor's host.goTo) */
  openProject: (name: string) => void;
  /** a project card's preview; kind rendering stays in the editor */
  renderPreview: (project: ProjectCard, width: number) => ReactNode;
  NewProjectDialog: ComponentType<NewProjectDialogProps>;
  OpenFolderDialog: ComponentType<OpenFolderDialogProps>;
  ImportMaterialDialog: ComponentType<ImportMaterialDialogProps>;
  /** the PowerPoint result dialog `projectArchive` reports through */
  showPptxResult: ShowPptxResult;
  /** open one Markdown file on its own, outside any project (`.design/standalone-markdown.md`); absent, the menu leaves it out */
  onOpenMarkdownFile?: () => void;
}

function permissions(caps: BackendCapabilities | undefined) {
  const has = (key: keyof BackendCapabilities) => backendSupports(caps, key);
  return {
    legacy: caps === undefined, projects: has('projects'), agent: has('agent'),
    create: has('write') && has('createProject'),
  };
}

/** What the provider hands down: the deps plus the factories built from its api client. */
export interface PortalValue extends PortalDeps {
  can: ReturnType<typeof permissions>;
  actions: ReturnType<typeof projectActions>;
  archive: ReturnType<typeof createProjectArchive>;
  /** remember the project and ask the surface to open it */
  open: (name: string) => void;
}

const PortalContext = createContext<PortalValue | null>(null);

export function PortalProvider({ deps, children }: { deps: PortalDeps; children: ReactNode }) {
  const value = useMemo<PortalValue>(() => {
    const open = (name: string) => {
      rememberOpen(name);
      deps.openProject(name);
    };
    return {
      ...deps,
      can: permissions(deps.capabilities),
      actions: projectActions(deps.api, { backendCapabilities: deps.capabilities, duplicateProject: deps.legacyDuplicate }),
      linksOn: deps.capabilities === undefined && deps.linksOn,
      archive: createProjectArchive(deps.api, deps.showPptxResult),
      open,
    };
  }, [deps]);
  return <PortalContext.Provider value={value}>{children}</PortalContext.Provider>;
}

export function usePortal(): PortalValue {
  const value = useContext(PortalContext);
  if (!value) throw new Error('PortalProvider is missing');
  return value;
}
