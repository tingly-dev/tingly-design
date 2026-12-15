import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';

/** How long a chunk may take before the loading screen says so instead of waiting forever. */
export const LOAD_TIMEOUT_MS = 20_000;

/** A chunk of the editor's own code: how to fetch it, and which of its exports is the component. */
export interface Chunk<M extends object = object, P = {}> {
  load: () => Promise<M>;
  pick: (module: M) => ComponentType<P>;
}

/** A chunk table's entry, where each row's module shape differs. */
export type AnyChunk<P = {}> = Chunk<any, P>;

/** Why a chunk did not arrive: what the browser said, or that it never settled. */
export interface LoadFailure {
  /** the browser's message, such as “Failed to fetch dynamically imported module: …” */
  message: string;
  timedOut: boolean;
  /** the seconds a timeout waited; 0 when the load failed rather than timed out */
  seconds: number;
  /** the script the failure names, when it is one of ours: a retry fetches it again under a new URL */
  url: string | null;
}

export interface LoadedComponent<P = {}> {
  Component: ComponentType<P> | null;
  failure: LoadFailure | null;
  /** true only while the chunk is being fetched: the first attempt or a retry, never after a failure */
  loading: boolean;
  retry: () => void;
}

/** What a load settled as, or — after the timeout — what it settled as too late to be shown. */
export type LoadOutcome<M extends object> =
  | { ok: true; module: M }
  | { ok: false; failure: LoadFailure };

/**
 * The same-origin script a failed dynamic import names. Browsers word the failure differently, and
 * only some of them include the address; the address is what lets a retry ask for it again.
 */
export function namedScript(message: string, origin?: string): string | null {
  const found = message.match(/https?:\/\/[^\s,)'"]+/i);
  if (!found) return null;
  try {
    const url = new URL(found[0]);
    const home = origin ?? (typeof location === 'undefined' ? undefined : location.origin);
    return !home || url.origin === home ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Wait for a chunk, but not forever: a promise that never settles becomes a timeout failure, and
 * one that settles after the timeout is handed to `late` so the editor can still appear or the
 * failed script's address can still be learned for the next retry.
 */
export function settleLoad<M extends object>(
  work: Promise<M>,
  timeoutMs: number,
  late?: (outcome: LoadOutcome<M>) => void,
): Promise<LoadOutcome<M>> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({
        ok: false,
        failure: {
          message: `the load did not settle within ${timeoutMs} ms`,
          timedOut: true,
          seconds: Math.max(1, Math.round(timeoutMs / 1000)),
          url: null,
        },
      });
    }, timeoutMs);
    work.then(
      (module) => {
        clearTimeout(timer);
        if (settled) return late?.({ ok: true, module });
        settled = true;
        resolve({ ok: true, module });
      },
      (error: unknown) => {
        clearTimeout(timer);
        const message = error instanceof Error ? error.message : String(error);
        const failure: LoadFailure = { message, timedOut: false, seconds: 0, url: namedScript(message) };
        if (settled) return late?.({ ok: false, failure });
        settled = true;
        resolve({ ok: false, failure });
      },
    );
  });
}

/**
 * A failed dynamic import is cached by the browser for the life of the page, so importing the same
 * address again rejects at once without a request. A retry asks for the script under a new URL,
 * which is the same file: its relative imports still resolve beside it.
 */
function importAgain<M extends object>(url: string, attempt: number): Promise<M> {
  const again = new URL(url);
  again.searchParams.set('dc-retry', String(attempt));
  return import(/* @vite-ignore */ again.href) as Promise<M>;
}

/**
 * Load a chunk and return it once it is here. While it loads there is no component, and a failure
 * or a load that never settles becomes a `failure` the loading screen can show with a retry. The
 * loader resolves before the component mounts, which keeps the mount timing the same as the first
 * load rather than letting `React.lazy` resolve synchronously from a warm module cache.
 */
export function useLoadedComponent<P = {}>(chunk: AnyChunk<P> | null, timeoutMs = LOAD_TIMEOUT_MS): LoadedComponent<P> {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Omit<LoadedComponent<P>, 'retry'>>({
    Component: null,
    failure: null,
    loading: !!chunk,
  });
  // the script a retry should ask for again; kept only for the chunk it was recorded for
  const retryFrom = useRef<{ chunk: AnyChunk<P>; url: string } | null>(null);

  useEffect(() => {
    setState({ Component: null, failure: null, loading: !!chunk });
    if (!chunk) {
      retryFrom.current = null;
      return;
    }
    let active = true;
    const prior = retryFrom.current;
    const work = attempt > 0 && prior?.chunk === chunk ? importAgain(prior.url, attempt) : chunk.load();
    // a chunk that is not the editor it should be is an error too, not a blank screen
    const componentOf = (module: Parameters<typeof chunk.pick>[0]): ComponentType<P> | null => {
      try {
        const Component = chunk.pick(module);
        return typeof Component === 'function' ? Component : null;
      } catch {
        return null;
      }
    };
    const notTheEditor: LoadFailure = { message: 'the loaded script does not export the editor', timedOut: false, seconds: 0, url: null };
    settleLoad(work, timeoutMs, (late) => {
      if (!active) return;
      // a chunk that arrives after the timeout is still the editor the person asked for
      if (late.ok) {
        const Component = componentOf(late.module);
        if (Component) setState({ Component, failure: null, loading: false });
      } else if (late.failure.url) retryFrom.current = { chunk, url: late.failure.url };
    }).then((outcome) => {
      if (!active) return;
      if (outcome.ok) {
        const Component = componentOf(outcome.module);
        setState(Component ? { Component, failure: null, loading: false } : { Component: null, failure: notTheEditor, loading: false });
        return;
      }
      if (outcome.failure.url) retryFrom.current = { chunk, url: outcome.failure.url };
      setState({ Component: null, failure: outcome.failure, loading: false });
    });
    return () => {
      active = false;
    };
  }, [chunk, attempt, timeoutMs]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}
