/**
 * Starting the Chrome or Edge this machine has, over its own debugging pipe: the flags it is
 * given, the protocol client, and one way to open it for a job and close it again. Rendering,
 * PDF printing and the page exports share it. Where the browser is (`chromeFind.ts`) and where
 * it runs (`chromeTemp.ts`) are their own files; `.design/chrome-launch.md` is the design.
 */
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

/** Whether the sandbox was already found unusable in this process: the next launch skips the failed attempt. */
let sandboxUnavailable = false;

/** Root, `tools.chromeSandbox: false` and `DC_CHROME_SANDBOX=0` turn it off from the start; a retry after `No usable sandbox` turns it off for the rest of the process. */
function sandboxOff(tools: ToolsConfig, env: ChromeEnv = process.env): boolean {
  return sandboxUnavailable || process.getuid?.() === 0 || tools.chromeSandbox === false || /^(0|false|off|no)$/i.test((env.DC_CHROME_SANDBOX ?? '').trim());
}

const NO_USABLE_SANDBOX = /no usable sandbox/i;
const isSandboxFailure = (text: string): boolean => NO_USABLE_SANDBOX.test(text);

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

  constructor(private child: ChildProcess) {
    this.watch(child);
  }

  private watch(child: ChildProcess) {
    child.stdio[2]?.on('data', (d: Buffer) => {
      if (this.child === child) this.said = (this.said + d.toString()).slice(-600);
    });
    // a Chrome that dies at once resets the pipes: that is a failed render, not a crash
    (child.stdio[3] as NodeJS.WritableStream | null)?.on('error', () => {});
    const input = child.stdio[4] as NodeJS.ReadableStream;
    input.on('error', () => {});
    input.setEncoding('utf8');
    input.on('data', (d: string) => {
      if (this.child !== child) return;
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
      if (this.child === child) this.said += `\n${e.message}`;
    });
    child.on('close', () => {
      if (this.child !== child) return;
      const why = this.said.trim().split('\n').slice(-3).join(' ');
      this.closed = new Error(why ? `Chrome closed: ${why}` : 'Chrome closed');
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

  /** Chrome said `No usable sandbox` and died; the last words say so. */
  get lastWords(): string {
    return this.said;
  }

  /** The same protocol, over a Chrome started again after the last one could not start: handlers and ids go on. */
  restart(child: ChildProcess): void {
    this.child = child;
    this.buf = '';
    this.said = '';
    this.closed = null;
    this.waiting.clear();
    this.watch(child);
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
 * If Chrome dies saying `No usable sandbox` (Ubuntu 23.10+ and most containers), it is tried
 * once more with `--no-sandbox`, and a log line says why; this is a local, headless render.
 * `signal` and `timeoutMs` stop it; `onStop` stops what else belongs to the job (an encoder).
 */
export function launchBrowser(o: { chrome: string; tmp: string; signal?: AbortSignal; timeoutMs?: number; onStop?: () => void; args?: string[] }): BrowserRun {
  const own = chromeTempFits(o.tmp) ? null : makeTempDir('chrome');
  const temp = own ?? o.tmp;
  mkdirSync(join(temp, 'tmp'), { recursive: true });
  mkdirSync(join(temp, 'profile'), { recursive: true });
  const tools = toolsConfig();
  const extra = [...chromeExtraArgs(process.env, tools), ...(o.args ?? [])];
  let noSandbox = sandboxOff(tools) || extra.includes('--no-sandbox');
  let retried = false;
  let stopped = false;

  const start = (): ChildProcess =>
    spawn(o.chrome, chromeArgs(join(temp, 'profile'), extra, noSandbox), {
      // Chrome's own TMPDIR is short even when the caller's is not
      env: { ...process.env, TMPDIR: join(temp, 'tmp'), TMP: join(temp, 'tmp'), TEMP: join(temp, 'tmp') },
      stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
    });

  let child = start();
  const cdp = new Cdp(child);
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

  /** `No usable sandbox` stayed even though the sandbox was already off: passing --no-sandbox again will not help. */
  const sandboxHelp = (why: string): Error =>
    new Error(`${why}\nChrome's sandbox cannot start on this machine, even with --no-sandbox. Use another Chrome or Edge (--chrome <path>, or tools.chrome), or look at the log with --keep-temp.`);

  const page = async () => {
    try {
      return await openPage();
    } catch (e) {
      const said = cdp.lastWords || (e as Error).message;
      if (stopped || !isSandboxFailure(said)) throw e;
      if (noSandbox || retried) throw sandboxHelp(said);
      // Ubuntu 23.10+'s AppArmor rule, a container, CI: the sandbox cannot start, and this is a local headless render.
      retried = true;
      noSandbox = true;
      log('warn', 'chrome.sandbox.retry', { chrome: o.chrome, why: 'No usable sandbox', fallback: '--no-sandbox', scope: 'local-headless' });
      const gone = new Promise<void>((ok) => (child.exitCode !== null || child.signalCode !== null ? ok() : child.once('close', () => ok())));
      child.kill('SIGKILL');
      await gone;
      if (stopped || o.signal?.aborted) throw e;
      child = start();
      cdp.restart(child);
      try {
        const opened = await openPage();
        // the rest of this process's launches skip the failed attempt
        sandboxUnavailable = true;
        return opened;
      } catch (again) {
        const why = cdp.lastWords || (again as Error).message;
        throw isSandboxFailure(why) ? sandboxHelp(why) : again;
      }
    }
  };

  const run: BrowserRun = {
    get browser() {
      return child;
    },
    cdp,
    temp,
    stop,
    page,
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
  return run;
}
