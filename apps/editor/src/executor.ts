import { sandboxDoc, type FromExecutor, type StatementResult, type ToExecutor } from '@dc/core';
import { SERVER } from './base';
import { t } from './i18n';

/**
 * The hidden, sandboxed iframe that runs model-written jQuery. Requests are
 * strictly sequential: one session, one statement at a time.
 */

let frame: HTMLIFrameElement | null = null;
let ready: Promise<void> | null = null;
const waiting = new Map<string, (m: FromExecutor) => void>();
let chain: Promise<unknown> = Promise.resolve();
let seq = 0;

let listen: AbortController | undefined;
export function closeExecutor(): void {
  listen?.abort();
  frame?.remove();
  frame = ready = null;
  for (const [id, finish] of waiting) finish({ dc: 'fail', id, error: t('app.executor.noResponse') });
  waiting.clear();
  chain = Promise.resolve();
}

function boot(): Promise<void> {
  if (ready) return ready;
  ready = new Promise<void>((resolve) => {
    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none';
    frame.srcdoc = sandboxDoc(SERVER, 'executor');
    listen = new AbortController();
    window.addEventListener('message', (e) => {
      if (!frame || e.source !== frame.contentWindow) return;
      const m = e.data as FromExecutor;
      if (m?.dc === 'ready') return resolve();
      if ('id' in m) {
        const fn = waiting.get(m.id);
        if (fn) {
          waiting.delete(m.id);
          fn(m);
        }
      }
    }, { signal: listen.signal });
    document.body.appendChild(frame);
  });
  return ready;
}

function send(m: ToExecutor): Promise<FromExecutor> {
  const p = chain.then(
    () =>
      new Promise<FromExecutor>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(m.id);
          reject(new Error(t('app.executor.noResponse')));
        }, 10000);
        waiting.set(m.id, (r) => {
          clearTimeout(timer);
          resolve(r);
        });
        frame!.contentWindow!.postMessage(m, '*');
      }),
  );
  chain = p.catch(() => {});
  return p;
}

export class ExecSession {
  private constructor(readonly id: string) {}

  /** `others`: the artboards (by file) a reply on a canvas may also reach with board() */
  static async begin(source: string, others?: Record<string, string>): Promise<{ session: ExecSession; markup: string }> {
    await boot();
    const id = 's' + ++seq;
    const r = await send({ dc: 'begin', id, source, ...(others && Object.keys(others).length ? { others } : {}) });
    if (r.dc === 'fail') throw new Error(r.error);
    if (r.dc !== 'begun') throw new Error('unexpected executor reply');
    return { session: new ExecSession(id), markup: r.markup };
  }

  async run(code: string): Promise<StatementResult> {
    const r = await send({ dc: 'run', id: this.id, code });
    if (r.dc === 'fail') return { ok: false, source: '', changed: false, error: r.error };
    if (r.dc !== 'result') throw new Error('unexpected executor reply');
    return r;
  }
}

/**
 * Re-run a finished reply on another version of the file (after a save conflict). A reply that reached
 * other artboards is re-run with them as they were, and `want` names the one whose result is wanted.
 */
export async function replay(statements: string[], source: string, others?: Record<string, string>, want?: string): Promise<string> {
  const { session } = await ExecSession.begin(source, others);
  let out = source;
  let wanted = want ? others?.[want] ?? '' : '';
  for (const s of statements) {
    const r = await session.run(s);
    if (!r.ok) throw new Error(t('app.executor.replayFailed', { error: r.error }));
    out = r.source;
    if (want && r.others?.[want] !== undefined) wanted = r.others[want];
  }
  return want ? wanted : out;
}
