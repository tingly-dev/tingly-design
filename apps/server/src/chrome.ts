/**
 * Starting the Chrome or Edge this machine has, over its own debugging pipe: the flags it is
 * given, the protocol client, and one way to open it for a job and close it again. Rendering,
 * PDF printing and the page exports share it. Where the browser is (`chromeFind.ts`) and where
 * it runs (`chromeTemp.ts`) are their own files; `.design/chrome-launch.md` is the design.
 */
import { matchLanguage, translator } from '@dc/i18n';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { toolsConfig, type ToolsConfig } from './config';
import { log } from './log';
import { chromeTempFits, keepChromeTemp, makeTempDir } from './chromeTemp';
import type { ChromeEnv } from './chromeFind';

export { describeSearch, describeSearchLines, findChrome, findOnPath, probeChrome, probeChromeCached, SOURCE_LABEL, versionOf } from './chromeFind';
export type { ChromeProbe, ChromeSource } from './chromeFind';

/** Flags the person gave (`--chrome-arg`, `TD_CHROME_ARGS`, `tools.chromeArgs`), on top of ours. */
export function chromeExtraArgs(env: ChromeEnv = process.env, tools: ToolsConfig = toolsConfig()): string[] {
  const out: string[] = [];
  const raw = env.TD_CHROME_ARGS?.trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) out.push(...parsed.filter((a): a is string => typeof a === 'string').map((a) => a.trim()).filter(Boolean));
      else log('warn', 'chrome.args.invalid', { from: 'TD_CHROME_ARGS' });
    } catch {
      log('warn', 'chrome.args.invalid', { from: 'TD_CHROME_ARGS' });
    }
  }
  out.push(...tools.chromeArgs);
  return [...new Set(out)];
}

// A failed launch must never relax isolation for this or a later job.
const sandboxFailure = /no usable sandbox|running as root without --no-sandbox|failed to move to new namespace|SUID sandbox helper binary was found/i;

/**
 * How we start Chrome: headless, driven over its debugging pipe. Our own flags come first, then
 * the person's (`extra`), then the profile we own: a `--user-data-dir` of their own would escape
 * the temp folder we clean up, so it is not passed on.
 */
export function chromeArgs(profile: string, extra: string[] = [], noSandbox = false): string[] {
  const theirs: string[] = [];
  for (let i = 0; i < extra.length; i++) {
    const a = extra[i];
    if (a === '--user-data-dir') {
      i++;
      continue;
    }
    if (a.startsWith('--user-data-dir=') || a === '--no-sandbox') continue;
    theirs.push(a);
  }
  const args = [
    '--headless=new',
    '--remote-debugging-pipe',
    // WebGL (a shader effect) draws on SwiftShader, the CPU: the same picture on every machine, GPU or not.
    // Chrome stopped falling back to it on its own (137+), so without the last flag every effect came out blank
    '--disable-gpu',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--hide-scrollbars',
    '--mute-audio',
    '--disable-background-networking',
    '--no-first-run',
    '--no-default-browser-check',
  ];
  if (noSandbox || extra.includes('--no-sandbox')) args.unshift('--no-sandbox');
  args.push(...theirs, `--user-data-dir=${profile}`, 'about:blank');
  return args;
}

/** Chrome's debugging protocol over the pipe it is started with: JSON messages ending in a NUL byte. */
export class Cdp {
  private id = 0;
  private waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
  private buf = '';
  private handlers: ((m: any) => void)[] = [];
  /** Set once Chrome has gone: a later request fails at once instead of waiting forever. */
  private closed: Error | null = null;
  /** What Chrome said last, to say why it stopped; reading it also keeps the pipe from filling. */
  private said = '';
  sandboxBlocked = false;

  constructor(private readonly child: ChildProcess, lang?: string) {
    let starting = true;
    child.stdio[2]?.on('data', (d: Buffer) => {
      // Chromium can append a long stack trace to the fatal line, even in the same chunk.
      const text = this.said + d.toString();
      if (starting && sandboxFailure.test(text)) this.sandboxBlocked = true;
      this.said = text.slice(-600);
    });
    // a Chrome that dies at once resets the pipes: that is a failed render, not a crash
    (child.stdio[3] as NodeJS.WritableStream | null)?.on('error', () => {});
    const input = child.stdio[4] as NodeJS.ReadableStream;
    input.on('error', () => {});
    input.setEncoding('utf8');
    input.on('data', (d: string) => {
      starting = false;
      this.buf += d;
      let i: number;
      while ((i = this.buf.indexOf('\0')) >= 0) {
        const msg = JSON.parse(this.buf.slice(0, i));
        this.buf = this.buf.slice(i + 1);
        if (msg.id !== undefined) {
          const w = this.waiting.get(msg.id);
          this.waiting.delete(msg.id);
          if (w) msg.error ? w.fail(new Error(msg.error.message)) : w.ok(msg.result);
        } else for (const h of this.handlers) h(msg);
      }
    });
    child.on('error', (e) => {
      this.said += `\n${e.message}`;
    });
    child.on('close', () => {
      const why = this.said.trim().split('\n').slice(-3).join(' ');
      this.closed = starting && this.sandboxBlocked
        ? new Error(translator(matchLanguage(lang) ?? undefined)('cli.chromeSandboxBlocked', { path: child.spawnfile }))
        : new Error(why ? `Chrome closed: ${why}` : 'Chrome closed');
      for (const w of this.waiting.values()) w.fail(this.closed);
      this.waiting.clear();
    });
  }

  on(h: (m: any) => void) {
    this.handlers.push(h);
  }

  send<T = any>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const id = ++this.id;
    return new Promise((ok, fail) => {
      if (this.closed) return fail(this.closed);
      this.waiting.set(id, { ok, fail });
      (this.child.stdio[3] as NodeJS.WritableStream).write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }
}

export interface BrowserRun {
  browser: ChildProcess;
  cdp: Cdp;
  /** The short folder Chrome runs in (its profile and TMPDIR); kept with `TD_KEEP_TEMP=1`. */
  temp: string;
  /** Kills Chrome (and whatever `onStop` adds). Safe to call more than once. */
  stop: () => void;
  /** A new page, attached: commands go to it through `send`. */
  page: () => Promise<{ sessionId: string; send: <T = any>(method: string, params?: object) => Promise<T> }>;
  /** Stops Chrome, waits until it has gone and removes the folders it ran in. */
  close: () => Promise<void>;
}

/**
 * Starts Chrome for one job in `tmp`, a folder the job owns: `close()` removes it. Chrome's own
 * profile and TMPDIR go in `tmp` when its path is short enough, otherwise in a short `td-…`
 * folder of their own, so a deep caller TMPDIR cannot make the socket path too long.
 *
 * `signal` and `timeoutMs` stop it; `onStop` stops what else belongs to the job (an encoder).
 */
export function launchBrowser(o: { pngChain?: boolean; chrome: string; tmp: string; lang?: string; signal?: AbortSignal; timeoutMs?: number; onStop?: () => void; args?: string[] }): BrowserRun {
  const own = chromeTempFits(o.tmp) ? null : makeTempDir('chrome');
  const temp = own ?? o.tmp;
  mkdirSync(join(temp, 'tmp'), { recursive: true });
  mkdirSync(join(temp, 'profile'), { recursive: true });
  const tools = toolsConfig();
  // The automatic Canvas chain drops free-form browser flags, but an operator's explicit sandbox opt-out
  // (`tools.chromeSandbox: false`, `DC_CHROME_SANDBOX=0`) still holds, as it does for every other export.
  const extra = o.pngChain ? [] : [...chromeExtraArgs(process.env, tools), ...(o.args ?? [])];
  const noSandbox = tools.chromeSandbox === false || /^(0|false|off|no)$/i.test(process.env.DC_CHROME_SANDBOX?.trim() ?? '');
  let stopped = false;
  const { DC_PNG_WORKER_KEY: _worker, DC_PNG_CALLER_KEY: _caller, ...browserEnv } = process.env;
  const child = spawn(o.chrome, chromeArgs(join(temp, 'profile'), extra, noSandbox), {
    env: { ...browserEnv, TMPDIR: join(temp, 'tmp'), TMP: join(temp, 'tmp'), TEMP: join(temp, 'tmp') },
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
  });
  const cdp = new Cdp(child, o.lang);
  const stop = () => {
    if (stopped) return;
    stopped = true;
    child.kill('SIGKILL');
    o.onStop?.();
  };
  o.signal?.addEventListener('abort', stop);
  // an already-aborted signal never fires its event
  if (o.signal?.aborted) stop();
  const timer = o.timeoutMs ? setTimeout(stop, o.timeoutMs) : null;

  const openPage = async () => {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    return { sessionId, send: <T = any>(method: string, params: object = {}) => cdp.send<T>(method, params, sessionId) };
  };

  return {
    browser: child,
    cdp,
    temp,
    stop,
    page: openPage,
    async close() {
      if (timer) clearTimeout(timer);
      o.signal?.removeEventListener('abort', stop);
      const exited = new Promise<void>((ok) => {
        if (child.exitCode !== null || child.signalCode !== null) ok();
        else child.once('close', () => ok());
      });
      stop();
      await exited;
      await new Promise((r) => setTimeout(r, 300));
      if (keepChromeTemp()) {
        log('warn', 'chrome.temp.kept', { temp, job: o.tmp });
        return;
      }
      // Chrome may still be flushing its profile for a moment; leftovers in the temp folder are not worth failing a job for
      for (const dir of own ? [temp, o.tmp] : [o.tmp]) {
        try {
          rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        } catch {
          /* the system clears its temp folder */
        }
      }
    },
  };
}
