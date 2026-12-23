import { keepsChanges, resolveEditability, type ProjectKind } from '@dc/core';
import type { Material } from '../components/ImportHere';
import { builtinEnabled, host, isWithheld, legacyBackend, supports } from './runtime';

type Action = 'home' | 'switchProject' | 'openFolder' | 'git' | 'chat';
type Run = () => void | Promise<void>;

// Resolve a destination, not an API permission. The caller owns its existing builtin
// (including the SPA's routing, preview rules and layout constraints).
function resolve(action: Action): Run | 'builtin' | null {
  const session = host;
  const context = () => ({ project: session!.project, readOnly: !keepsChanges(resolveEditability({ canWrite: supports('write') })) });
  switch (action) {
    case 'switchProject': {
      const open = session?.onOpenProject;
      if (open) return () => open(context());
      return resolve('home');
    }
    case 'home': {
      if (!session) return 'builtin';
      const navigate = session.navigate;
      return navigate ? () => navigate(null) : null;
    }
    case 'openFolder': {
      if (!session) return legacyBackend() ? 'builtin' : null;
      const open = session.onOpenFolder;
      return open ? () => open(context()) : null;
    }
    case 'git':
    case 'chat': {
      const key = action === 'git' ? 'git' : 'agent';
      if (session && !session[key]) return null;
      const open = action === 'git' ? session?.onOpenGit : session?.onOpenChat;
      if (open) return () => open(context());
      return builtinEnabled(key) ? 'builtin' : null;
    }
    default: return null;
  }
}

export function actionSource(action: Action): 'host' | 'builtin' | null {
  const result = resolve(action);
  return typeof result === 'function' ? 'host' : result;
}

/** Recheck at invocation. A failed host operation is never replayed as a builtin. */
export function dispatchAction(action: Action, builtin?: Run): void | Promise<void> {
  const run = resolve(action);
  return run === 'builtin' ? builtin?.() : run?.();
}

// Listing needs a destination as well as backend discovery.
export function canListProjects(): boolean {
  return supports('projects') && (!host || (!!host.navigate && !host.onOpenProject));
}

export function canReadEntries(): boolean {
  return supports('entries');
}

// The kind supplies its own list. Narrow it by the operations a pick (including
// a folder and its supporting files) can actually perform on this backend.
export function canImportMaterial(kind: ProjectKind | null, material: Material): boolean {
  // what the open work withholds (a Markdown file opened on its own keeps no uploads) holds on a legacy backend too
  if (legacyBackend() && !isWithheld('upload')) return true;
  if (!supports('write')) return false;
  if (material === 'pptx') return supports('keepUpload');
  if (!supports('upload')) return false;
  // a motion piece's sound needs a backend that keeps and serves `audio/`
  switch (material) {
    case 'data': return supports('assetList') && supports('assets');
    case 'page': case 'markdown': return supports('keepUpload');
    case 'drawing': return kind !== 'design' || supports('keepUpload');
    case 'font': case 'image': return true;
    case 'audio': return supports('audio');
  }
}
