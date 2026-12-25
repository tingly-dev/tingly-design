/**
 * The `tingly-design` command (the npm package's `bin`). Each command is the word the
 * editor already shows for the same action (Open, New, Check, Export); see .design/cli.md.
 *
 * Flags that change where things live (--projects) have to be in the environment before
 * the server's modules read it, so everything past argument parsing is imported lazily.
 */
import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_LANGUAGE, matchLanguage, translator, type Language } from '@dc/i18n';
import type { PostIssue } from '@dc/core';
import { isMarkdownPath } from '@dc/core/markdownFile';
import type { Ctx } from './commands';

/** Before the config is read (a bad argument): the locale, then English. */
const preLang: Language = matchLanguage(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG) ?? DEFAULT_LANGUAGE;
const tPre = translator(preLang);

class CliError extends Error {
  constructor(
    message: string,
    public code = 2,
  ) {
    super(message);
  }
}

const { values: opts, positionals } = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        projects: { type: 'string' },
        json: { type: 'boolean' },
        port: { type: 'string' },
        host: { type: 'string' },
        title: { type: 'string' },
        size: { type: 'string' },
        look: { type: 'string' },
        as: { type: 'string' },
        'files-only': { type: 'boolean' },
        format: { type: 'string' },
        out: { type: 'string' },
        post: { type: 'string' },
        check: { type: 'boolean' },
        'print-plan': { type: 'boolean' },
        speed: { type: 'string' },
        fps: { type: 'string' },
        quality: { type: 'string' },
        width: { type: 'string' },
        height: { type: 'string' },
        board: { type: 'string' },
        slide: { type: 'string' },
        tab: { type: 'string' },
        view: { type: 'string' },
        scale: { type: 'string' },
        snapshots: { type: 'boolean' },
        force: { type: 'boolean' },
        file: { type: 'string' },
        continue: { type: 'string' },
        new: { type: 'boolean' },
        interactive: { type: 'boolean', short: 'i' },
        global: { type: 'boolean' },
        name: { type: 'boolean', short: 'n' },
        since: { type: 'string' },
        limit: { type: 'string' },
        chrome: { type: 'string' },
        'chrome-arg': { type: 'string', multiple: true },
        'keep-temp': { type: 'boolean' },
        at: { type: 'string' },
        bpm: { type: 'string' },
        only: { type: 'string' },
        ops: { type: 'string' },
        'dry-run': { type: 'boolean' },
        id: { type: 'string' },
        value: { type: 'string' },
        remove: { type: 'boolean' },
        problems: { type: 'boolean' },
        from: { type: 'string' },
        to: { type: 'string' },
        source: { type: 'string' },
        query: { type: 'string' },
        every: { type: 'string' },
        by: { type: 'string' },
        max: { type: 'string' },
        scope: { type: 'string' },
        effect: { type: 'string' },
        version: { type: 'boolean', short: 'v' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (e) {
    // node's own wording names the option; the hint around it follows the language
    console.error(tPre('cli.badArgs', { message: (e as Error).message }));
    process.exit(2);
  }
})();

if (opts.projects) process.env.DC_PROJECTS = resolve(expandHome(opts.projects));
// the browser flags have to be in the environment before the server's modules read them
if (opts.chrome) process.env.TD_CHROME = opts.chrome;
if (opts['chrome-arg']?.length) {
  let kept: string[] = [];
  try {
    const parsed = JSON.parse(process.env.TD_CHROME_ARGS || '[]');
    if (Array.isArray(parsed)) kept = parsed.filter((a): a is string => typeof a === 'string');
  } catch {
    // a malformed environment value is dropped; the flags typed here still count
  }
  process.env.TD_CHROME_ARGS = JSON.stringify([...kept, ...opts['chrome-arg']]);
}
if (opts['keep-temp']) process.env.TD_KEEP_TEMP = '1';
const [command = 'open', ...rest] = positionals;
// run from the repository, the command serves the built editor too (there is no Vite beside it)
// (export and check --snapshots may start one to draw pages in)
if (['serve', 'open', 'export', 'check', 'mcp', 'prompt'].includes(command) && !process.env.NODE_ENV) process.env.NODE_ENV = 'production';

// `tingly-design list | head` closes the pipe early; that is not an error
process.stdout.on('error', (e: NodeJS.ErrnoException) => (e.code === 'EPIPE' ? process.exit(0) : undefined));

// `--projects` has to be in the environment before the modules that read it, so paths and the config load here
const layout = await import('./layout');
const { CONFIG } = await import('./config');
const { configureLog } = await import('./log');
// the config's editor.lang is the host's default; the locale is the fallback, then English
const lang: Language = matchLanguage(CONFIG.editor.lang) ?? preLang;
const t = translator(lang);
// a command that answers and exits keeps the server's own log to warnings, unless the config says otherwise
if (command !== 'serve' && command !== 'open' && CONFIG.log.level === undefined) configureLog('warn');
const cmd = await import('./commands');
const ctx: Ctx = { lang };
// a command that needs pages drawn (export, check --snapshots) starts a private server for itself
ctx.startEditor = async () => (await import('./serve')).startServer({ port: 0, host: '127.0.0.1', announce: false });

function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? resolve(homedir(), p.slice(2)) : p;
}

/** A path as a person reads it: relative to where they are when it is below it. */
function show(abs: string): string {
  const rel = relative(process.cwd(), abs);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : abs;
}

const print = (v: unknown) => console.log(JSON.stringify(v, null, 2));
const project = (arg: string | undefined, command: string) => cmd.resolveProject(ctx, arg, command, opts.name || process.env.DC_PROJECT_ARG === 'name' ? 'name' : 'path');
/** While the editor's page opens in Chrome (a few seconds), a terminal says so. */
const tty = () => process.stderr.isTTY && !opts.json;
const opening = () => tty() && process.stderr.write(t('cli.opening'));
const clearLine = () => tty() && process.stderr.write('\r\x1b[K');

// ---------------------------------------------------------------- open, serve

async function start(port: number, host: string, fallback: boolean) {
  const { startServer } = await import('./serve');
  try {
    return await startServer({ port, host });
  } catch (e) {
    if (!fallback || (e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
    const s = await startServer({ port: 0, host });
    console.error(t('cli.portBusy', { port, free: s.port }));
    return s;
  }
}

/** The editor in the person's browser; a machine without one just gets the address printed. */
function browse(url: string): void {
  const [bin, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  const child = spawn(bin, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}

/** `open ./README.md`: one Markdown file edited where it lives, no project made (markdownFiles.ts, .design/standalone-markdown.md). */
async function openMarkdown(arg: string): Promise<void> {
  const path = resolve(arg.replace(/^~(?=$|[\\/])/, homedir()));
  const running = opts.port ? null : await editor();
  if (running) {
    const { openFileOn } = await import('./running');
    const { project } = await openFileOn(running, path, lang);
    const url = `${running.editor}?p=${encodeURIComponent(project)}`;
    if (opts.json) return print({ url, running: true, pid: running.pid, file: path });
    console.log(t('cli.attached', { url, pid: running.pid }));
    return browse(url);
  }
  const { openMarkdownFile } = await import('./markdownFiles');
  const { HttpError } = await import('./store');
  const { project } = await openMarkdownFile(path).catch((e) => {
    throw e instanceof HttpError ? new CliError(t(`errors.${e.key}`, e.params)) : e;
  });
  const s = await start(opts.port ? Number(opts.port) : (CONFIG.server.port ?? 8787), opts.host ?? CONFIG.server.host, !opts.port);
  const url = `${s.url}?p=${encodeURIComponent(project)}`;
  if (opts.json) print({ url, running: false, port: s.port, file: path });
  else {
    console.log(t('cli.servingFile', { version: layout.VERSION, url, file: path }));
    browse(url);
  }
  const { stopOnSignal } = await import('./serve');
  stopOnSignal(s);
}

async function open(arg: string | undefined): Promise<void> {
  if (arg && isMarkdownPath(arg)) return openMarkdown(arg);
  // an editor already running on this projects folder takes the project; asking for a port means a server of its own
  const running = opts.port ? null : await editor();
  if (running) {
    const { call } = await import('./running');
    const dir = arg ? (await project(arg, 'open')).dir : undefined;
    const name = !dir ? undefined : (await import('./store')).nameOfFolder(dir) ?? (await call<{ name: string }>(running, 'api/links', lang, { path: dir })).name;
    const url = name ? `${running.editor}?p=${encodeURIComponent(name)}` : running.editor;
    if (opts.json) return print({ url, running: true, pid: running.pid, projects: layout.PROJECTS_DIR });
    console.log(t('cli.attached', { url, pid: running.pid }));
    return browse(url);
  }
  let name: string | undefined;
  if (arg) {
    const { linkFolder, nameOfFolder } = await import('./store');
    const dir = (await project(arg, 'open')).dir;
    name = nameOfFolder(dir) ?? (await linkFolder(dir));
  }
  const s = await start(opts.port ? Number(opts.port) : (CONFIG.server.port ?? 8787), opts.host ?? CONFIG.server.host, !opts.port);
  const url = name ? `${s.url}?p=${encodeURIComponent(name)}` : s.url;
  if (opts.json) print({ url, running: false, port: s.port, projects: layout.PROJECTS_DIR });
  else {
    console.log(t('cli.serving', { version: layout.VERSION, url, dir: layout.PROJECTS_DIR }));
    browse(url);
  }
  const { stopOnSignal } = await import('./serve');
  stopOnSignal(s);
}

/** The server a host runs: `node server.mjs` is this command, so the two never differ. */
async function serve(): Promise<void> {
  const { runServer } = await import('./serve');
  await runServer({ port: opts.port ? Number(opts.port) : (CONFIG.server.port ?? 8787), host: opts.host ?? CONFIG.server.host });
}

// ---------------------------------------------------------------- new

async function create(kind: string | undefined, target: string | undefined): Promise<void> {
  // `new` with nothing to go on, in a terminal, asks; -i asks for what is missing even when some is given
  const ask = opts.interactive || (!kind && !target && process.stdin.isTTY && process.stderr.isTTY);
  if (!ask) {
    const p = await cmd.create(ctx, { kind, target, title: opts.title, size: opts.size, look: opts.look, global: opts.global });
    if (opts.json) print({ name: p.name, kind, dir: p.dir });
    else console.log(t('cli.created', { kind: t(`cli.kind.${p.kind}`), name: p.name, path: show(p.dir) }));
    return;
  }
  if (!process.stdin.isTTY) throw new CliError(t('cli.needTerminal'));
  const { terminalWizard } = await import('./wizard');
  // a bare name lands in the current directory unless --global, so that is where a name has to be free
  const global = await cmd.bareNamesGlobal(ctx, opts.global);
  const w = terminalWizard(t as (key: string, params?: Record<string, string>) => string, process.stdin, process.stderr, global ? 'projects' : '.');
  try {
    const given = await cmd.wizardGiven(ctx, { kind, target, title: opts.title, size: opts.size });
    const taken = global ? (await cmd.projects()).map((c) => c.name) : await readdir(process.cwd()).catch(() => []);
    const answer = await w.run(given, new Set(taken));
    const p = await cmd.create(ctx, { kind: answer.kind, target: answer.target, title: answer.title, size: answer.size ? answer.size.join('x') : undefined, look: opts.look, global: opts.global });
    if (opts.json) print({ name: p.name, kind: answer.kind, dir: p.dir });
    else console.log(t('cli.created', { kind: t(`cli.kind.${p.kind}`), name: p.name, path: show(p.dir) }));
    // the next step of the journey: open it, or say how
    if (!opts.json && (await w.confirm('openNow'))) {
      w.close();
      await open(p.dir);
    } else if (!opts.json) console.log(t('cli.createdNext', { path: /\s/.test(show(p.dir)) ? JSON.stringify(show(p.dir)) : show(p.dir) }));
  } finally {
    w.close();
  }
}

// ---------------------------------------------------------------- list

async function list(arg: string | undefined): Promise<void> {
  if (!arg) {
    const cards = await cmd.projects();
    if (opts.json) return print(cards);
    if (!cards.length) return void console.log(t('cli.listEmpty', { dir: layout.PROJECTS_DIR }));
    table(cards.map((c) => [c.name, t(`cli.kind.${c.kind}`), c.title, c.path ?? '']));
    return;
  }
  const o = await cmd.outline(await project(arg, 'list'));
  if (opts.json) return print(o);
  console.log(`${o.name} · ${t(`cli.kind.${o.kind}`)} · ${o.title}${o.duration !== undefined ? ` · ${seconds(o.duration)}` : ''}`);
  table(
    o.items.map((i) => [
      i.type,
      i.id,
      i.size ? `${i.size[0]}×${i.size[1]}` : i.start !== undefined ? `${seconds(i.start)} +${seconds(i.duration ?? 0)}${i.transition ? ` ${i.transition}` : ''}` : i.words !== undefined ? t('cli.words', { n: i.words }) : (i.source ?? ''),
      i.title ?? '',
    ]),
    '  ',
  );
}

const seconds = (ms: number) => t('cli.seconds', { n: (ms / 1000).toFixed(1) });

function table(rows: string[][], indent = ''): void {
  const widths = rows[0]?.map((_, c) => Math.max(...rows.map((r) => r[c].length))) ?? [];
  for (const r of rows) console.log(indent + r.map((cell, c) => (c === r.length - 1 ? cell : cell.padEnd(widths[c]))).join('  ').trimEnd());
}

// ---------------------------------------------------------------- history

/** The change log, as the editor's History shows it: who changed which file, and how. */
async function history(arg: string | undefined): Promise<void> {
  const p = await project(arg, 'history');
  const h = await cmd.history(ctx, p, { since: opts.since, limit: opts.limit ? Number(opts.limit) || 1 : undefined });
  if (opts.json) return print({ name: h.name, entries: h.entries, more: h.more });
  if (!h.entries.length) return void console.log(t(h.since ? 'cli.historyNone' : 'cli.historyEmpty', { name: p.name }));
  if (h.more) console.log(t('cli.historyMore', { count: h.more }));
  const when = (at: string) => new Date(at).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  table(h.entries.map((e) => [e.id, when(e.at), t(`app.actor.${e.actor}`, { defaultValue: e.actor }), e.file, e.prompt ? `${e.summary} · “${e.prompt.replace(/\s+/g, ' ').slice(0, 60)}”` : e.summary]));
}

/** The editor running on this projects folder, if any (running.ts). */
async function editor() {
  const { findEditor } = await import('./running');
  return findEditor();
}

// ---------------------------------------------------------------- check

async function check(arg: string | undefined): Promise<number> {
  if (!arg) return machine();
  const p = await project(arg, 'check');
  if (opts.snapshots) opening();
  const r = await cmd.check(ctx, p, { snapshots: opts.snapshots, out: opts.out, pick: { board: opts.board, slide: opts.slide, tab: opts.tab, view: opts.view }, format: opts.format?.split(',').map((f) => f.trim()).filter(Boolean) }).finally(() => opts.snapshots && clearLine());
  if (opts.json) print({ name: r.name, kind: r.kind, problems: r.problems, ...(r.snapshots ? { snapshots: r.snapshots.files } : {}) });
  else if (!r.problems.length) console.log(t('cli.noProblems', { name: p.name }));
  else {
    table(r.problems.map((x) => [x.file, x.level, x.code === 'canvas' || x.code === 'layout' || x.code === 'slides' || x.code === 'audio' ? t(`cli.${x.code}Rules.${x.rule}`, { ...x.params, defaultValue: x.rule ?? '' }) : t(`cli.problems.${x.code}`, { ...x.params, file: x.file, ref: x.ref ?? '', message: x.message ?? '' })]));
    console.log(t('cli.problemCount', { count: r.problems.length }));
  }
  if (r.snapshots && !opts.json) {
    console.log(t('cli.snapshotsWrote', { count: r.snapshots.files.length, dir: show(r.snapshots.dir) }));
    for (const f of r.snapshots.files.slice(0, 20)) console.log(`  ${show(f)}`);
  }
  return r.errors ? 1 : 0;
}

/** What this machine can do: the diagnostics the editor shows across its dialogs, in one place. */
async function machine(): Promise<number> {
  const { renderCapabilities } = await import('./render');
  const { describeSearch, probeChromeCached, SOURCE_LABEL, versionOf } = await import('./chrome');
  const { claudeAvailable } = await import('./delegate');
  const probe = probeChromeCached();
  const chrome = probe.path;
  const chromeVersion = chrome ? await versionOf(chrome) : null;
  const { ffmpeg } = await renderCapabilities();
  const claude = claudeAvailable();
  const running = await editor();
  if (opts.json) return print({ version: layout.VERSION, projects: layout.PROJECTS_DIR, chrome, chromeSource: probe.source, chromeVersion, chromeSearched: probe.searched, ffmpeg, claude, editor: running ? { url: running.editor, pid: running.pid, version: running.version } : null }), 0;
  const line = (ok: boolean, text: string) => console.log(`${ok ? '✓' : '✗'} ${text}`);
  console.log(t('cli.machine.title', { version: layout.VERSION }));
  console.log(`  ${t('cli.machine.projects', { dir: layout.PROJECTS_DIR })}`);
  line(
    !!chrome,
    chrome
      ? t('cli.machine.chrome', {
          path: chrome,
          source: probe.source ? t('cli.machine.chromeSource', { source: SOURCE_LABEL[probe.source] }) : '',
          version: chromeVersion ? t('cli.machine.chromeVersion', { version: chromeVersion }) : '',
        })
      : probe.explicit
        ? t('cli.machine.chromeMissingAt', { from: probe.explicit.from, value: probe.explicit.value, searched: describeSearch(probe) })
        : t('cli.machine.noChrome', { searched: describeSearch(probe) }),
  );
  line(ffmpeg, t(ffmpeg ? 'cli.machine.ffmpeg' : 'cli.machine.noFfmpeg'));
  line(claude, t(claude ? 'cli.machine.claude' : 'cli.machine.noClaude'));
  console.log(`  ${running ? t('cli.machine.running', { url: running.editor, pid: running.pid }) : t('cli.machine.notRunning')}`);
  return 0;
}

// ---------------------------------------------------------------- export

async function exportProject(arg: string | undefined): Promise<number> {
  const p = await project(arg, 'export');
  if (p.kind === 'design' && opts.as?.toLowerCase() === 'png' && opts.scale !== undefined && !['1', '2'].includes(opts.scale)) throw new CliError(t('cli.pngScale'));
  const stop = new AbortController();
  const cancel = () => stop.abort();
  if (p.kind === 'design' && opts.as?.toLowerCase() === 'png') {
    process.once('SIGINT', cancel);
    process.once('SIGTERM', cancel);
  }
  const num = (v: string | undefined) => (v !== undefined && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined);
  const r = await cmd
    .exportProject({ ...ctx, signal: stop.signal }, p, {
      as: opts.as,
      out: opts.out,
      post: opts.post,
      filesOnly: opts['files-only'],
      board: opts.board,
      slide: opts.slide,
      tab: opts.tab,
      view: opts.view,
      scale: num(opts.scale),
      format: opts.format?.split(',').map((f) => f.trim()).filter(Boolean),
      speed: num(opts.speed),
      fps: num(opts.fps),
      width: num(opts.width),
      height: num(opts.height),
      quality: opts.quality === 'low' || opts.quality === 'medium' ? opts.quality : undefined,
      onProgress: tty() ? (format, done, total) => process.stderr.write(`\r${t('cli.rendering', { format, done, total })}`) : undefined,
      onOpening: opening,
    })
    .finally(() => { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); clearLine(); });
  if (opts.json) print(r.zip ? { file: r.files[0], ...r.zip, ...(r.notes ? { notes: r.notes } : {}) } : r.post ? { files: r.files, post: r.post } : r.vector ? { formats: r.formats, vector: r.vector } : r.formats ? r.formats : { files: r.files, failed: r.failed, ...(r.warnings ? { warnings: r.warnings } : {}) });
  else {
    for (const f of r.files) console.log(t('cli.wrote', { file: show(f) }));
    if (r.post) {
      console.log(t('cli.postFolder', { dir: show(r.post.dir) }));
      if (r.post.starter) console.log(t('cli.postStarter'));
    }
    for (const w of r.warnings ?? []) console.error(`warning: ${w}`);
    for (const f of r.failed) console.error(t('cli.exportFailed', f));
    for (const n of r.notes ?? []) console.log(`  ${t(`claudeDesign.note.${n.key}`, n.params)}`);
    for (const v of r.vector ?? []) console.error(`  ${t(v.level === 'error' ? 'cli.postError' : 'cli.postWarning')} ${v.scene ? `${v.scene}${v.tag ? ` <${v.tag}${v.id ? `#${v.id}` : ''}>` : ''} ` : ''}${t(`motion.vector.${v.code}`)}`);
  }
  return r.failed.length ? 1 : 0;
}

// ---------------------------------------------------------------- assemble

/** One issue as a person reads it: level, where (`cues[2].start`), and the wording for its code. */
function postIssueLine(issue: PostIssue): string {
  const where = issue.index !== undefined ? `cues[${issue.index}]${issue.field ? `.${issue.field}` : ''}` : (issue.field ?? '');
  const message = t(`cli.post.${issue.code}`, issue.params as Record<string, string | number> | undefined);
  const level = t(issue.level === 'error' ? 'cli.postError' : 'cli.postWarning');
  return [level, where, message].filter(Boolean).join(' ');
}

/** `tingly-design assemble <post folder>`: check, print the resolved plan, or mix and caption the video. */
async function assemble(arg: string | undefined): Promise<number> {
  const dir = resolve(expandHome(arg ?? '.'));
  const { postCheck, postPlan, postAssemble, PostError } = await import('./post');
  const printIssues = (issues: PostIssue[]) => {
    for (const issue of issues) console.error(postIssueLine(issue));
    const errors = issues.filter((i) => i.level === 'error').length;
    const warnings = issues.length - errors;
    if (errors || warnings) console.error(t('cli.postSummary', { errors, warnings }));
  };
  try {
    if (opts['print-plan']) {
      const r = await postPlan(dir);
      printIssues(r.issues);
      if (opts.json) print(r);
      else if (r.plan) print(r.plan);
      return r.issues.some((i) => i.level === 'error') || !r.plan ? 1 : 0;
    }
    const c = await postCheck(dir);
    if (opts.check) {
      if (opts.json) print({ dir: c.dir, issues: c.issues, ...(c.plan ? { plan: c.plan } : {}), ...(c.video ? { video: c.video } : {}) });
      else printIssues(c.issues);
      return c.issues.some((i) => i.level === 'error') ? 1 : 0;
    }
    if (c.issues.some((i) => i.level === 'error')) {
      printIssues(c.issues);
      return 1;
    }
    if (c.issues.length) printIssues(c.issues);
    const out = await postAssemble(dir, { ...(opts.out ? { out: resolve(expandHome(opts.out)) } : {}) });
    if (opts.json) print(out);
    else {
      console.log(t('cli.wrote', { file: show(out.file) }));
      for (const f of out.sidecarFiles) console.log('  ' + show(f));
    }
    return 0;
  } catch (e) {
    if (e instanceof PostError) {
      printIssues(e.issues);
      if (e.message && e.message !== 'post failed') console.error(e.message);
      return 1;
    }
    throw e;
  }
}

// ---------------------------------------------------------------- prompt

/** The request bar's Hand to Claude Code: the steps as it works (in a terminal), then what it said and what it changed. */
async function promptCommand(arg: string | undefined, text: string | undefined): Promise<number> {
  const p = await project(arg, 'prompt');
  // Ctrl+C stops the run, as the editor's Stop button does, and the command still reports what it changed
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  const r = await cmd.prompt(ctx, p, {
    text,
    file: opts.file,
    resume: opts.continue,
    fresh: opts.new,
    source: 'cli',
    signal: stop.signal,
    onStep: tty() ? (step) => process.stderr.write(`  · ${t(`prompt.step.${step.op}`, { target: step.target ?? '', within: step.within ?? '' })}\n`) : undefined,
  }).finally(clearLine);
  if (opts.json) print(r);
  else {
    if (r.text) console.log(r.text);
    if (r.outcome === 'stopped') console.error(t('cli.promptStopped'));
    if (r.entries.length) {
      console.log(t('cli.promptChanged', { count: r.entries.length }));
      table(r.entries.map((e) => [e.id, e.file, e.summary]), '  ');
    } else console.log(t('cli.promptNoChanges'));
    if (r.session) console.log(t('cli.promptContinue', { project: arg, session: r.session }));
  }
  return r.outcome === 'done' ? 0 : 1;
}

// ---------------------------------------------------------------- motion

const MOTION_SUBS = ['outline', 'sample', 'edit', 'look'];
const list_ = (v: string | undefined) => v?.split(',').map((x) => x.trim()).filter(Boolean);

/** The edits `--ops` names: a file, `-` for standard input, or the JSON itself. */
async function readOps(arg: string | undefined): Promise<unknown> {
  if (!arg) throw new CliError(t('cli.needOps'));
  let text: string;
  if (arg === '-') {
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    text = Buffer.concat(chunks).toString('utf8');
  } else if (/^\s*[[{]/.test(arg)) text = arg;
  else {
    const { readFile } = await import('node:fs/promises');
    const path = resolve(expandHome(arg));
    text = await readFile(path, 'utf8').catch(() => {
      throw new CliError(t('cli.noFileAt', { path: show(path) }), 1);
    });
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new CliError(t('cli.badOpsJson', { detail: (e as Error).message }));
  }
}

/** `score <render|beats|fit> <project> <score file>`: a soundtrack score as a WAV or its beat table (`.design/music-score.md`; only while scores are on). */
async function scoreCommand(sub: string | undefined, arg: string | undefined, file: string | undefined): Promise<number> {
  if (sub === 'fit') {
    const p = await project(arg, 'motion');
    const r = await cmd.scoreFit(ctx, p, { at: list_(opts.at), bpm: opts.bpm, format: opts.format });
    if (opts.json) return print(r), 0;
    console.log(t('cli.scoreFitCuts', { cuts: r.cuts.map((c) => `${c.name ? `${c.name} ` : ''}${seconds(c.at)}`).join(', ') || '-' }));
    for (const [i, c] of r.candidates.entries()) {
      console.log(t('cli.scoreFitHead', { bpm: c.bpm, meter: `${c.meter[0]}/4`, start: c.start, worst: c.worst, duration: c.clipDuration ?? '-' }));
      for (const s of c.sections) console.log(t('cli.scoreFitSection', { name: s.name, bars: s.bars, lands: seconds(s.lands), error: s.error == null ? '' : ` (${s.error >= 0 ? '+' : ''}${s.error} ms)` }));
      if (c.shared.length) console.log(t('cli.scoreFitShared', { cuts: c.shared.map((x) => seconds(x)).join(', ') }));
    }
    if (!r.candidates.length) console.log(t('cli.scoreFitNone'));
    return 0;
  }
  if ((sub !== 'render' && sub !== 'beats') || !file) throw new CliError(t('cli.scoreUsage'));
  const p = await project(arg, 'motion');
  const r = await cmd.scoreCommand(ctx, p, sub, file, opts.out);
  if (opts.json || 'beats' in r) return print(r), 0;
  console.log(t('cli.scoreDone', { file: r.file, seconds: seconds(r.seconds * 1000) }));
  return 0;
}

/** `motion <outline|sample|edit> [project]` (the project may also come first): the motion model and typed timing edits (.design/motion-stack.md §7). */
async function motionCommand(a: string | undefined, b: string | undefined): Promise<number> {
  const [sub, arg] = a && MOTION_SUBS.includes(a) ? [a, b] : b && MOTION_SUBS.includes(b) ? [b, a] : [undefined, undefined];
  if (!sub) throw new CliError(t('cli.motionUsage'));
  const p = await project(arg, 'motion');
  const time = (ms: number) => cmd.formatTimeOf(ms);
  if (sub === 'outline') {
    const o = await cmd.motionOutline(ctx, p, { format: opts.format });
    if (opts.json) return print(o), 0;
    console.log(t('cli.motionOutline', { name: o.name, format: o.format, width: o.size[0], height: o.size[1], fps: o.fps, duration: seconds(o.duration) }));
    for (const s of o.scenes) {
      console.log(t('cli.motionScene', { id: s.id, start: seconds(s.start), duration: seconds(s.duration), transition: s.transition.kind === 'cut' ? '' : ` · ${s.transition.kind} ${time(s.transition.duration)}` }));
      table(s.elements.map((e) => [String(e.index), e.id ? `#${e.id}` : `<${e.tag}>`, `${time(e.from)}–${time(e.to)}`, [e.in && `in ${e.in}`, e.out && `out ${e.out}`, e.keys && `keys ${e.keys}`, e.stagger && `stagger ${e.stagger}`, e.split && `split ${e.split}`, e.states && `to ${e.states}`, e.path && `path ${e.path}`, e.camera && `camera ${e.camera}`, e.origin && `origin ${e.origin}`].filter(Boolean).join(' · '), e.text ?? '']), '  ');
      if (s.beats?.length) console.log(t('cli.motionBeats', { beats: s.beats.map((b) => `${b.name} ${time(b.at)}`).join(', ') }));
      if (s.magic?.length) console.log(t('cli.motionMagic', { pairs: s.magic.map((m) => `${m.key} ${m.from}→${m.to}`).join(', ') }));
      for (const i of s.issues) console.log(`  ${i.level} ${i.element}: ${i.message}`);
    }
    if (o.cuts) console.log(`warning: ${t('cli.problems.cuts', { count: o.cuts.count })}`);
    return 0;
  }
  if (sub === 'sample') {
    const r = await cmd.motionSample(ctx, p, { at: list_(opts.at), format: opts.format, only: list_(opts.only) });
    if (opts.json) return print(r), 0;
    for (const f of r.frames) {
      console.log(t('cli.motionSampleAt', { t: time(f.t) }));
      for (const s of f.scenes) {
        console.log(`  ${s.id} @${time(s.local)}${s.leaving ? ` (${s.leaving.kind} ${Math.round(s.leaving.p * 100)}%)` : ''}`);
        table(s.elements.map(({ index, id, visible, ...v }) => [String(index), id ? `#${id}` : '', visible ? '' : t('cli.motionHidden'), Object.entries(v).map(([k, x]) => `${k} ${typeof x === 'object' ? JSON.stringify(x) : x}`).join(' ')]), '    ');
      }
    }
    return 0;
  }
  if (sub === 'look') {
    const r = await cmd.motionLook(ctx, p, { at: list_(opts.at), every: opts.every, by: opts.by, max: opts.max ? Number(opts.max) : undefined, format: opts.format, out: opts.out });
    if (opts.json) return print(r), 0;
    console.log(t('cli.motionLook', { file: r.file, count: r.frames.length }));
    table(r.frames.map((f) => [String(f.n), time(f.t), f.label]), '  ');
    return 0;
  }
  const r = await cmd.motionEdit(ctx, p, { ops: await readOps(opts.ops), dry: opts['dry-run'] });
  if (opts.json) return print(r), 0;
  if (!r.changes.length) console.log(t('cli.motionNoChange'));
  else {
    table(r.changes.map((c) => [c.scene, c.element, c.attr, `${c.before ?? '—'} → ${c.after ?? '—'}`]), '  ');
    console.log(t(r.dry ? 'cli.motionDry' : 'cli.motionEdited', { count: r.changes.length, files: r.files.length }));
  }
  for (const i of r.issues) console.log(`  ${i.level} ${i.scene} ${i.element}: ${i.message}`);
  return 0;
}

// ---------------------------------------------------------------- content

const EFFECTS_SUBS = ['list', 'save', 'use'] as const;

/** `effects <list|save|use> [project]`: the effects catalog (`.design/motion-effects-catalog.md`). */
async function effectsCommand(a: string | undefined, b: string | undefined): Promise<number> {
  const sub = EFFECTS_SUBS.find((x) => x === a);
  if (!sub) throw new CliError(t('cli.effectsUsage'));
  const p = await project(b, 'motion');
  const scope = opts.scope === 'project' || opts.scope === 'mine' ? opts.scope : 'all';
  const r = await cmd.effectsCommand(ctx, p, { sub, query: opts.query, scope, name: opts.effect });
  if (opts.json) return print(r), 0;
  if ('effects' in r && r.effects) {
    if (!r.effects.length) console.log(t('cli.effectsNone'));
    table(r.effects.map((e) => [e.scope, e.name, e.kind, e.props.map((x) => x.name).join(','), e.description]), '  ');
    for (const e of r.effects) for (const x of e.problems) console.log(`  ${e.name}: ${x}`);
    for (const u of r.updates) console.log(t('cli.effectsUpdate', { name: u.name, have: u.have, latest: u.latest }));
    return 0;
  }
  console.log(t(sub === 'save' ? 'cli.effectsSaved' : 'cli.effectsUsed', { name: r.name, version: r.version }));
  return 0;
}

const CONTENT_SUBS = ['list', 'set', 'check', 'adopt', 'rename'];

/** A value typed for `content set --value`: JSON when it reads as JSON, else the text itself. */
function typedValue(v: string): unknown {
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}

/** `content <list|set|check> [project]` (the project may also come first): the work's values (.design/content-i18n.md §12). */
async function contentCommand(a: string | undefined, b: string | undefined): Promise<number> {
  const [sub, arg] = a && CONTENT_SUBS.includes(a) ? [a, b] : b && CONTENT_SUBS.includes(b) ? [b, a] : [undefined, undefined];
  if (!sub) throw new CliError(t('cli.contentUsage'));
  const p = await project(arg, 'content');
  if (sub === 'adopt' || sub === 'rename') {
    if (sub === 'rename' && (!opts.from || !opts.to)) throw new CliError(t('cli.needRename'));
    const r = sub === 'adopt' ? await cmd.contentAdopt(ctx, p, { source: opts.source, dry: opts['dry-run'] }) : await cmd.contentRename(ctx, p, { from: opts.from!, to: opts.to!, dry: opts['dry-run'] });
    if (opts.json) return print(r), 0;
    console.log(r.summary);
    if (r.files.length) console.log(`  ${r.files.join(', ')}`);
    return 0;
  }
  if (sub === 'set') {
    if (!opts.id) throw new CliError(t('cli.needContentId'));
    if (opts.value === undefined && !opts.remove) throw new CliError(t('cli.needContentValue'));
    const r = await cmd.contentSet(ctx, p, { id: opts.id, value: opts.value === undefined ? undefined : typedValue(opts.value), remove: opts.remove, dry: opts['dry-run'] });
    if (opts.json) return print(r), 0;
    console.log(t('cli.contentSet', { id: r.id, summary: r.summary }));
    return 0;
  }
  const o = await cmd.contentList(ctx, p, { problems: sub === 'check' || opts.problems });
  if (opts.json) return print(o), 0;
  const show = (v: unknown) => (v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v));
  if (!o.rows.length) console.log(t(sub === 'check' ? 'cli.contentFine' : 'cli.contentNone', { name: o.name }));
  for (const r of o.rows) {
    console.log(`${r.id}  ${show(r.value)}${r.overridden ? ' *' : ''}  (${r.uses.length})`);
    for (const x of r.problems) console.log(`  ${x.code}: ${x.message}`);
  }
  if (o.problems) console.log(t('cli.contentProblems', { count: o.problems }));
  // check fails on what draws wrong: a missing value, an embed name the artboard does not take
  return sub === 'check' && o.rows.some((r) => r.problems.some((x) => x.code !== 'unused')) ? 1 : 0;
}

// ---------------------------------------------------------------- skills

/** The format references Claude Code reads, listed or copied into a folder's .claude/skills/. */
async function skillsCommand(sub: string | undefined, to: string | undefined): Promise<void> {
  if (sub === undefined || sub === 'list') {
    const all = await cmd.skills();
    if (opts.json) return print(all.map(({ text: _, ...s }) => s));
    table(all.map((s) => [s.word, s.name, s.description.length > 90 ? `${s.description.slice(0, 89)}…` : s.description]));
    return;
  }
  if (sub !== 'add') throw new CliError(t('cli.skillsUsage'));
  const r = await cmd.addSkills({ to, force: opts.force });
  if (opts.json) return print(r);
  for (const s of r.skills) console.log(t(`cli.skill.${s.state}`, { file: show(s.file) }));
  if (r.skills.some((s) => s.state === 'kept')) console.log(t('cli.skillsKept'));
}

// ---------------------------------------------------------------- mcp

/** The MCP server over stdio, for an agent that starts it as a command: one JSON-RPC message per line, stdout carries nothing else. */
async function mcp(): Promise<void> {
  const { handleMcp } = await import('./mcp');
  const { createInterface } = await import('node:readline');
  // anything a module prints would break the protocol: the server's own log already goes to stderr
  console.log = console.error;
  const write = (v: unknown) => process.stdout.write(JSON.stringify(v) + '\n');
  const pending = new Set<Promise<void>>();
  const requests = new Map<string | number, AbortController>();
  const dispatch = async (message: import('./mcp').JsonRpc) => {
    const id = message?.id;
    if (message?.method === 'notifications/cancelled') {
      const target = message.params?.requestId;
      if (typeof target === 'number' || typeof target === 'string') requests.get(target)?.abort();
    }
    if (id == null || message?.method !== 'tools/call' || message.params?.name !== 'export') return handleMcp(message, lang, false);
    const controller = new AbortController();
    requests.set(id, controller);
    try { return await handleMcp(message, lang, false, controller.signal); }
    finally { requests.delete(id); }
  };
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    let m: unknown;
    try {
      m = JSON.parse(line);
    } catch {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    // a long export must not hold up a ping
    const job = Promise.all((Array.isArray(m) ? m : [m]).map(dispatch)).then((rs) => {
      const replies = rs.filter((r) => r !== null);
      if (replies.length) write(Array.isArray(m) ? replies : replies[0]);
    });
    pending.add(job);
    void job.finally(() => pending.delete(job));
  }
  await Promise.all(pending);
}

// ---------------------------------------------------------------- import

/** A project from a .zip, a Claude Design package (a .zip or the folder Claude Code saved), or a Claude Docs Markdown export, the same as the launcher's Import a project. */
async function importProject(arg: string | undefined): Promise<void> {
  if (!arg) throw new CliError(t('cli.needZip'));
  const { readFile, stat } = await import('node:fs/promises');
  const path = resolve(expandHome(arg));
  const info = await stat(path).catch(() => {
    throw new CliError(t('cli.noFileAt', { path: show(path) }), 1);
  });
  const { unpackProject, importFiles, readTree, MAX_ARCHIVE_INPUT, describePptx } = await import('./archive');
  if (!info.isDirectory() && info.size > MAX_ARCHIVE_INPUT) throw new CliError(t('errors.archiveInputTooBig'), 1);
  const { projectDir } = await import('./store');
  const done = info.isDirectory() ? await importFiles(await readTree(path), basename(path)) : await unpackProject(new Uint8Array(await readFile(path)), basename(path));
  if (opts.json) print({ ...done, dir: projectDir(done.name) });
  else {
    console.log(t(done.claudeDesign ? 'cli.importedClaudeDesign' : 'cli.imported', { name: done.name, path: show(projectDir(done.name)), kind: done.claudeDesign ? t(`cli.kind.${done.claudeDesign}`) : '' }) + (done.systems.length ? ` ${t('cli.importedSystems', { systems: done.systems.join(', ') })}` : ''));
    for (const n of done.notes) console.log(`  ${t(`claudeDesign.note.${n.key}`, n.params)}`);
    if (done.pptx) {
      console.log(t('cli.pptxKept', { source: resolve(projectDir(done.name), done.pptx.source), report: resolve(projectDir(done.name), done.pptx.report) }));
      for (const d of done.pptx.diagnostics) console.log(`  ${d.part ?? ''}${d.object ? ` [${d.object}]` : ''}: ${describePptx(d, t)}`);
    }
  }
}

// ---------------------------------------------------------------- main

async function main(): Promise<number> {
  if (opts.version) return console.log(layout.VERSION), 0;
  if (opts.help || command === 'help') return console.log(t('cli.help', { version: layout.VERSION, projects: show(layout.PROJECTS_DIR) })), 0;
  switch (command) {
    case 'open':
      await open(rest[0]);
      return -1;
    case 'serve':
      await serve();
      return -1;
    case 'new':
      await create(rest[0], rest[1]);
      return 0;
    case 'list':
      await list(rest[0]);
      return 0;
    case 'check':
      return check(rest[0]);
    case 'export':
      return exportProject(rest[0]);
    case 'assemble':
      return assemble(rest[0]);
    case 'import':
      await importProject(rest[0]);
      return 0;
    case 'history':
      await history(rest[0]);
      return 0;
    case 'prompt':
      return promptCommand(rest[0], rest.slice(1).join(' ') || undefined);
    case 'motion':
      return motionCommand(rest[0], rest[1]);
    case 'score':
      return scoreCommand(rest[0], rest[1], rest[2]);
    case 'effects':
      return effectsCommand(rest[0], rest[1]);
    case 'content':
      return contentCommand(rest[0], rest[1]);
    case 'sizes': {
      const groups = cmd.sizesList(ctx, rest[0]);
      if (opts.json) {
        print(groups);
        return 0;
      }
      for (const g of groups) {
        console.log(`${g.title} (${g.group})`);
        table(g.sizes.map((s) => [s.id, `${s.width}x${s.height}`, s.name, s.for]), '  ');
      }
      return 0;
    }
    case 'skills':
      await skillsCommand(rest[0], rest[1]);
      return 0;
    case 'mcp':
      await mcp();
      return 0;
    default:
      throw new CliError(t('cli.unknownCommand', { name: command }));
  }
}

try {
  const code = await main();
  // open and serve keep running until a signal
  if (code >= 0) process.exitCode = code;
} catch (e) {
  const { HttpError } = await import('./store');
  const { PptxImportError, describePptx } = await import('./archive');
  if (e instanceof PptxImportError) {
    const error = t(`errors.${e.key}`, e.params);
    const diagnostics = e.diagnostics.map(d => ({ ...d, message: describePptx(d, t) }));
    if (opts.json) print({ error, code: e.key, diagnostics });
    else {
      console.error(error);
      for (const d of diagnostics) console.error(`  ${d.part ?? ''}${d.object ? ` [${d.object}]` : ''}: ${d.message}`);
    }
    process.exitCode = 1;
  }
  else if (e instanceof CliError || e instanceof cmd.CommandError) console.error(e.message), (process.exitCode = e.code);
  else if (e instanceof HttpError) console.error(t(`errors.${e.key}`, e.params)), (process.exitCode = 1);
  else console.error((e as Error).message), (process.exitCode = 1);
}
