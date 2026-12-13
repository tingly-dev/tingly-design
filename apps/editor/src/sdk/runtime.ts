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
  project: string;
  navigate?: (project: string | null) => void;
  topBar: boolean;
  agent: boolean;
  git: boolean;
  capabilities?: BackendCapabilities;
}
export let host: EditorHost | null = null;

export function attachHost(next: EditorHost): () => void {
  if (host) throw new Error('Only one DesignEditor may be mounted');
  host = next;
  return () => { host = null; };
}

export function supports(key: keyof BackendCapabilities): boolean {
  if (host && (key === 'agent' || key === 'git') && !host[key]) return false;
  return backendSupports(host?.capabilities, key);
}

export function outsideEditor(e: Event): boolean {
  return !!host && (!(e.target instanceof Node) || !host.root.contains(e.target));
}

export const editorQuery = () => new URLSearchParams(host ? { p: host.project } : location.search);
