import { backendSupports, type BackendCapabilities } from '@dc/core';

/** The existing commands and store live outside React. One lease owns their environment. */
export interface EditorHost {
  root: HTMLElement;
  project: string;
  navigate?: (project: string | null) => void;
  topBar: boolean;
  agent: boolean;
  capabilities?: BackendCapabilities;
}
export let host: EditorHost | null = null;

export function attachHost(next: EditorHost): () => void {
  if (host) throw new Error('Only one DesignEditor may be mounted');
  host = next;
  return () => { host = null; };
}

export function supports(key: keyof BackendCapabilities): boolean {
  return (!host || key !== 'agent' || host.agent) && backendSupports(host?.capabilities, key);
}

export function outsideEditor(e: Event): boolean {
  return !!host && (!(e.target instanceof Node) || !host.root.contains(e.target));
}

export const editorQuery = () => new URLSearchParams(host ? { p: host.project } : location.search);
