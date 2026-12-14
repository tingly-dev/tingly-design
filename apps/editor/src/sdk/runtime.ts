import { backendSupports, type BackendCapabilities } from '@dc/core';

// Keep the runtime independent of the React entry and its Console imports.
type Open = (context: { project: string; readOnly: boolean }) => void | Promise<void>;

/** The existing commands and store live outside React. One lease owns their environment. */
export interface EditorHost {
  onOpenProject?: Open;
  onOpenFolder?: Open;
  onOpenGit?: Open;
  onOpenChat?: Open;
  root: HTMLElement;
  portals?: HTMLElement;
  project: string;
  navigate?: (project: string | null) => void;
  topBar: boolean;
  agent: boolean;
  git: boolean;
  builtinAgent?: boolean;
  builtinGit?: boolean;
  export?: boolean;
  capabilities?: BackendCapabilities;
  legacyDuplicate?: boolean;
}
export let host: EditorHost | null = null;

export function attachHost(next: EditorHost): () => void {
  if (host) throw new Error('Only one DesignEditor may be mounted');
  host = next;
  return () => { host = null; };
}

// The SPA has one health probe but no SDK host. Never fall through from an SDK session
// with legacy health to capabilities from a previous surface.
let spaCapabilities: BackendCapabilities | undefined;
let spaLegacyDuplicate: boolean | undefined;
export function setSpaCapabilities(value: BackendCapabilities | undefined, legacyDuplicate?: boolean) {
  spaLegacyDuplicate = legacyDuplicate;
  spaCapabilities = value;
}
export function legacyBackend() {
  return (host ? host.capabilities : spaCapabilities) === undefined;
}

export function supports(key: keyof BackendCapabilities): boolean {
  if (host && (key === 'agent' || key === 'git') && !host[key]) return false;
  return backendSupports(host ? host.capabilities : spaCapabilities, key, host ? host.legacyDuplicate : spaLegacyDuplicate);
}

/** A host callback and the built-in surface are independent. Neither grants HTTP access. */
export function builtinEnabled(key: 'agent' | 'git'): boolean {
  return (key === 'agent' ? host?.builtinAgent : host?.builtinGit) !== false && supports(key);
}

/** Legacy shared menu followed server export; standalone browser actions were always available. */
export function showExports(surface: 'shared' | 'local' = 'shared'): boolean {
  return host?.export ?? (surface === 'local' || supports('export'));
}

/** Body-level coordinates without styling, locking or hiding the host's other children. */
export const portalContainer = () => host?.portals ?? document.body;
export const editorBody = () => host?.root ?? document.body;
export const editorRoot = () => host?.root ?? document.documentElement;

export function outsideEditor(e: Event): boolean {
  return !!host && (!(e.target instanceof Node) || (!host.root.contains(e.target) && !host.portals?.contains(e.target)));
}

export const editorQuery = () => new URLSearchParams(host ? { p: host.project } : location.search);
