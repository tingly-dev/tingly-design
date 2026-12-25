import { create } from 'zustand';
import { headlessRun, headlessWarn } from './headlessSink';

/**
 * The toasts every surface shows (`.design/suite-architecture.md` §1.2): their own small store,
 * outside the editor's state, so the portal can draw them without importing `store/index.ts`.
 * The command line's headless runs catch an error toast here instead of showing it.
 */

interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
  /** one thing the toast offers to do, such as undoing what it reports */
  action?: { label: string; run: () => void };
}

interface ToastState {
  toasts: Toast[];
}

export const useToastStore = create<ToastState>(() => ({ toasts: [] }));

/** Take one off the screen, such as the one whose action just ran. */
export function dismissToast(id: number): void {
  useToastStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

let toastId = 0;

export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action']): void {
  // an export run from the command line reports its errors there, and nothing else needs showing
  if (headlessRun(text, kind)) return;
  const id = ++toastId;
  useToastStore.setState((s) => ({ toasts: [...s.toasts, { id, text, kind, action }].slice(-4) }));
  setTimeout(
    () => dismissToast(id),
    kind === 'error' ? 7000 : action ? 6000 : Math.max(3500, text.length * 60),
  );
}

/** A note that the result is worse than asked for but was made: a toast on screen, a `warning:` line on the command line. */
export function warn(text: string): void {
  if (headlessWarn(text)) return;
  toast(text);
}
