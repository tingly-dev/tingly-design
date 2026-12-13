import { builtinEnabled, host, supports } from './runtime';

type Action = 'home' | 'switchProject' | 'openFolder' | 'git' | 'chat';
type Run = () => void | Promise<void>;

// Resolve a destination, not an API permission. The caller owns its existing builtin
// (including the SPA's routing, preview rules and layout constraints).
function resolve(action: Action): Run | 'builtin' | null {
  const session = host;
  const context = () => ({ project: session!.project, readOnly: !supports('write') });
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
      if (!session) return 'builtin';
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

// Neither discovery endpoint is in the explicit HTTP capability set.
export function canListProjects(): boolean {
  return !host || (host.capabilities === undefined && !!host.navigate && !host.onOpenProject);
}

export function canReadEntries(): boolean {
  return !host || host.capabilities === undefined;
}

// File/folder imports keep originals via upload; linked pages and conversions
// need separate project routes. None are advertised by the explicit contract.
export function canImportFiles(): boolean {
  return host?.capabilities === undefined;
}
