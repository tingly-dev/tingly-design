import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { agentBrief, agentFolderName, agentMakesImages, agentSkillName, countRuns, decodeClaude, describeTool, interjectNote, isCheck, parseCheck, parseConversation, resumeLost, runsSince, RUNS_FILE, sessionFor, type AgentAsk, type Conversation, type InterjectionState, type ProjectKind, type TurnEntry, type Verification } from '@dc/core';
import type { Language } from '@dc/i18n';
import { replyLanguage } from './i18n';
import { PROJECTS_DIR, ROOT } from './layout';
import { linkedProjects, projectDir, readRefs, projectsIn, subsIn, type Reference } from './store';
import { publish } from './hub';
import { logDebug, logInfo, logWarn } from './log';
import { aiResolved, claudeLaunch } from './aiconfig';
import { spawnClaude, claudeCommand } from './claudeBin';
import { TurnWriter } from './transcript';
import { createAgentWorkspace } from './agentWorkspace';

/**
 * The slow agent: Claude Code, run headless in this repository (or the
 * bundle folder), where it finds .claude/skills and scripts/.
 *
 * It edits the canvas files directly with its own tools. It never talks to
 * the editor: the file watcher notices each write and every open editor
 * re-renders, exactly as it would for an edit made in a terminal.
 */

export function claudeAvailable(): boolean {
  return claudeCommand().path !== null;
}


/** A message the person sent into a turn after it started, and its transcript entry. */
interface Interjection {
  text: string;
  entry: Extract<TurnEntry, { interject: string }>;
}

type SendResult = 'sent' | 'queued' | 'failed';

/** Running Claude Code processes by run id, stopped with the server. One run may try more than once. */
interface Run {
  project: string;
  stop: () => void;
  /** write a message into this run; 'queued' while an attempt is between processes, or when its claude takes no stream input */
  send: (text: string) => SendResult;
}
const children = new Map<string, Run>();
export function stopDelegates(): void {
  for (const c of children.values()) c.stop();
}
/** Stop one run because the person asked to. False when it is not running (or not in this project). */
export function stopDelegate(project: string, id: string): boolean {
  const c = children.get(id);
  if (!c || c.project !== project) return false;
  c.stop();
  return true;
}

/** Whether this run's Claude Code process is alive in this server. */
export function isDelegateRunning(id: string): boolean {
  return children.has(id);
}

/**
 * Hand a message to a running turn (.design/chat-interject.md). With stream-json input it
 * is written into the process and read right after the tool call in flight; a claude that
 * cannot take one queues it for the next turn. Null when the run is not running here.
 */
export function delegateMessage(project: string, id: string, text: string): SendResult | null {
  const c = children.get(id);
  if (!c || c.project !== project) return null;
  const r = c.send(text);
  return r === 'failed' ? null : r;
}

/** Which projects have a delegate running, so file changes can be credited to it. */
export const activeDelegates = new Map<string, number>();

export interface DelegateRequest extends AgentAsk {
  /** a Claude Code session to continue (the `session` an earlier run reported) instead of the project's own conversation */
  resume?: string;
  /** start a new conversation instead of continuing the project's */
  fresh?: boolean;
  /** where the request came from, for the project's conversation (default: the editor) */
  source?: 'editor' | 'cli' | 'mcp';
}

const conversationFile = (project: string) => join(projectDir(project), '.claude-session.json');

/** The Claude Code conversation the project keeps (local to this machine, like .runs.json). */
export function readConversation(project: string): Conversation | null {
  try {
    return parseConversation(readFileSync(conversationFile(project), 'utf8'));
  } catch {
    return null;
  }
}

function keepConversation(project: string, c: Conversation): void {
  try {
    writeFileSync(conversationFile(project), JSON.stringify(c) + '\n', 'utf8');
  } catch (e) {
    logWarn('delegate.keepFailed', { project, error: (e as Error).message });
  }
}

/** Start the project's next Claude Code request from scratch. */
export function forgetConversation(project: string): void {
  try {
    rmSync(conversationFile(project), { force: true });
  } catch {
    // nothing to forget
  }
}


/**
 * What a request tells Claude Code about the project's references, and what it is allowed to do with
 * them: each folder is added to the folders it may read, and every project in them but the open one
 * is closed to Edit and Write, so a reference is consulted and never changed (.design/folder-groups.md).
 */
export function referenceArgs(own: string, refs: Reference[]): { note: string; dirs: string[]; deny: string[] } {
  const live = refs.filter((r) => r.state !== 'missing');
  const lines = live.map((r) =>
    r.state === 'project'
      ? `- ${r.abs}/ (${agentFolderName(r.kind!).toLowerCase()} project)`
      : `- ${r.abs}/ (a folder of projects: ${(r.members ?? []).map((m) => `${m.name} (${agentFolderName(m.kind).toLowerCase()})`).join(', ')})`,
  );
  const closed = live.flatMap((r) => (r.state === 'project' ? [r.abs] : projectsIn(r.abs).map((m) => m.dir))).filter((d) => d !== own);
  return {
    note: lines.length ? `Reference folders. Read them when the request points at them or they hold something this work should match; they belong to other work, so never edit, create or delete anything in them. A project's own README or index file says how it is laid out.\n${lines.join('\n')}` : '',
    dirs: live.map((r) => r.abs).filter((d) => d !== own),
    deny: closed.map((d) => `Edit(/${d}/**)`),
  };
}

/** The projects of their own inside this project's folder: Claude is told they are not this project's files. */
function subNote(abs: string): string {
  const subs = subsIn(abs);
  if (!subs.length) return '';
  const lines = subs.map((m) => `- ${m.dir}/ (${agentFolderName(m.kind)})`);
  return `Sub-projects. These folders inside this project are projects of their own, drawn separately and used as artifacts elsewhere. Their files are not this project's files: do not list, check or edit them as part of this work, and touch one only when the request is about it.\n${lines.join('\n')}`;
}


export function startDelegate(project: string, req: DelegateRequest, kind: ProjectKind = 'design', lang: Language = 'en', imageOn = false): string {
  const id = randomUUID().slice(0, 8);
  const absProject = projectDir(project);
  // a run gets a folder of its own, outside the product repository: no repository CLAUDE.md, skills or settings
  const workspace = createAgentWorkspace();
  const cli = workspace.cli;
  const dir = absProject;
  const skillFile = join(ROOT, '.claude', 'skills', agentSkillName(kind), 'SKILL.md');
  // a dashboard reads files only from data/ and a design system keeps its pictures in its own assets/: neither gets the tool
  const images = imageOn && agentMakesImages(kind);
  const refs = referenceArgs(absProject, readRefs(project));
  const brief = agentBrief({ kind, project, dir, absProject, skillFile, ask: req, replyLanguage: replyLanguage(lang), notes: [refs.note, subNote(absProject)], kindTools: true, newProject: true, images, cli });
  const promptText = brief.prompt;

  // On Windows cmd.exe cannot carry the multi-line prompt or system prompt in an argument: the prompt goes on
  // stdin and the system prompt in a file (.design/claude-locate.md §3.1). Elsewhere the one-shot argv form is
  // unchanged; streaming input always takes the prompt on stdin.
  const winText = process.platform === 'win32';
  const systemText = brief.systemPrompt;
  let systemFile: string | null = null;
  if (winText) {
    try {
      systemFile = join(tmpdir(), `dc-claude-system-${randomUUID()}.txt`);
      writeFileSync(systemFile, systemText, 'utf8');
    } catch {
      systemFile = null;
    }
  }

  // stream-json input keeps stdin open for the whole turn: a message written there is read
  // right after the tool call in flight (.design/chat-interject.md). A claude that does not
  // take it falls back to one-shot, where a message is queued for the next turn.
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    'acceptEdits',
    '--allowedTools',
    brief.allowedTools.join(','),
    systemFile ? '--append-system-prompt-file' : '--append-system-prompt',
    systemFile ?? systemText,
  ];
  // a clean run by default: no user CLAUDE.md, skills, hooks, plugins or MCP servers. The settings dialog can hand them back.
  if (!aiResolved().claude.seeGlobalConfig) args.push('--safe-mode');
  const launch = claudeLaunch();
  if (launch.model) args.push('--model', launch.model);
  // the project, the format reference and anything to consult; the folder Claude Code runs in is the run's own
  args.push('--add-dir', absProject, '--add-dir', join(ROOT, '.claude', 'skills'));
  for (const d of refs.dirs) args.push('--add-dir', d);
  // a project linked from elsewhere on disk: its own folder
  const linked = linkedProjects().get(project);
  if (linked && linked !== absProject) args.push('--add-dir', linked);
  // other work is read-only, and the product's own source is not this project's to edit
  const deny = [...refs.deny];
  for (const d of ['apps', 'packages', 'scripts', 'e2e', 'evals', '.design', '.claude', 'docs', 'site']) {
    const p = join(ROOT, d);
    if (absProject !== p && !absProject.startsWith(p + sep)) deny.push(`Edit(${p}/**)`);
  }
  for (const f of ['CLAUDE.md', 'package.json', 'pnpm-workspace.yaml']) {
    const p = join(ROOT, f);
    if (absProject !== p) deny.push(`Edit(${p})`);
  }
  if (deny.length) args.push('--disallowedTools', [...new Set(deny)].join(','));
  const argsFor = (mode: 'stream' | 'oneshot', resumeId: string | undefined) => {
    const a = [...args];
    // Windows one-shot reads the prompt from stdin; elsewhere it rides on the command line
    if (mode === 'oneshot' && !winText) a.splice(1, 0, promptText);
    else if (mode === 'stream') a.push('--input-format', 'stream-json', '--replay-user-messages', '--include-partial-messages');
    if (resumeId) a.push('--resume', resumeId);
    return a;
  };

  // the project's conversation is continued unless the request asks for a new one
  const resume = sessionFor(req, readConversation(project));

  activeDelegates.set(project, (activeDelegates.get(project) ?? 0) + 1);
  publish(project, { type: 'delegate', id, state: 'start', text: req.prompt, at: Date.now(), source: req.source === 'cli' || req.source === 'mcp' ? req.source : 'editor', ...(resume ? { continued: true } : {}) });

  const started = Date.now();
  const log = new TurnWriter(project, {
    id,
    agent: 'claude',
    prompt: req.prompt,
    source: req.source === 'cli' || req.source === 'mcp' ? req.source : 'editor',
    state: 'running',
    ...(resume ? { continued: true } : { continued: false }),
    startedAt: started,
    steps: [],
    files: [],
  });
  let steps = 0;
  const meta = { run: id, project, kind, model: launch.model ?? 'default', promptChars: req.prompt.length, attachments: req.attachments?.length ?? 0, continued: !!resume };
  logInfo('delegate.start', meta);
  let stopped = false;
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const absDir = resolve(ROOT, dir);
  /** The check that failed, and what the last successful one found: the run's evidence when `.runs.json` is not there. */
  let checkFailure: string | undefined;
  let lastCheck: Verification | null = null;
  /** The tool calls of the process in flight, by id, so a result can be read as a check or another tool. */
  const toolUses = new Map<string, { name: string; command?: string }>();

  /** The project's latest report, when an open editor has written one. */
  const readRuns = (): unknown => {
    try {
      return JSON.parse(readFileSync(join(absProject, RUNS_FILE), 'utf8'));
    } catch {
      return null;
    }
  };

  /** What a run can say about checking itself: a fresh report, the last successful check, or nothing. */
  const verificationNow = (ok: boolean, text: string): Verification => {
    if (checkFailure) return { state: 'failed', reason: checkFailure };
    const report = readRuns();
    if (report && runsSince(report, started)) {
      const counted = countRuns(report);
      if (counted) {
        const at = typeof (report as { at?: unknown }).at === 'string' ? String((report as { at: string }).at) : undefined;
        return counted.errors
          ? { state: 'failed', ...counted, ...(at ? { at } : {}), reason: `${counted.errors} error(s) in the report` }
          : { state: 'verified', ...counted, ...(at ? { at } : {}) };
      }
    }
    if (lastCheck) return lastCheck;
    if (stopped) return { state: 'unverified', reason: 'stopped' };
    return { state: 'unverified', ...(ok ? {} : { reason: text.trim().slice(0, 200) || 'the run ended with an error' }) };
  };

  /** Every message sent into this turn, in order, so echoes can mark them read. */
  const interjections: Interjection[] = [];
  const mark = (it: Interjection, state: InterjectionState) => {
    it.entry.state = state;
    log.touch();
    publish(project, { type: 'delegate', id, state: 'progress', interjection: { text: it.text, state, at: Date.now() } });
  };
  const open = () => interjections.filter((it) => it.entry.state === 'sent' || it.entry.state === 'queued');

  /** Hold a message for the next turn: this claude takes no stream input, or an attempt is between processes. */
  const queue = (text: string): SendResult => {
    const entry = { interject: text, state: 'queued' as const, at: Date.now() };
    log.turn.steps.push(entry);
    interjections.push({ text, entry });
    log.touch();
    publish(project, { type: 'delegate', id, state: 'progress', interjection: { text, state: 'queued', at: Date.now() } });
    return 'queued';
  };

  // the run outlives one process: a retry swaps the child underneath it, and a message sent meanwhile is queued
  let currentChild: ReturnType<typeof spawnClaude> | null = null;
  let currentSend: ((text: string) => SendResult) | null = null;
  children.set(id, {
    project,
    stop: () => {
      stopped = true;
      currentChild?.kill('SIGTERM');
    },
    send: (text) => (currentSend ? currentSend(text) : queue(text)),
  });

  const finish = (ok: boolean, text: string) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    children.delete(id);
    currentSend = null;
    currentChild = null;
    if (systemFile) {
      try {
        rmSync(systemFile, { force: true });
      } catch {
        // a leftover file in the system temp folder is harmless
      }
    }
    // Keep this run counted until the watcher has credited its last writes. A new run may
    // start during the grace period, so decrement the current count, not a captured one.
    setTimeout(() => {
      const n = (activeDelegates.get(project) ?? 1) - 1;
      if (n <= 0) activeDelegates.delete(project);
      else activeDelegates.set(project, n);
    }, 1500);
    const outcome = stopped ? 'stopped' : ok ? 'done' : 'error';
    const verification = verificationNow(ok, text);
    const fields = { ...meta, outcome, ms: Date.now() - started, steps, verification: verification.state };
    if (outcome === 'error') logWarn('delegate.finish', { ...fields, error: text.slice(0, 300) });
    else logInfo('delegate.finish', fields);
    log.turn.verification = verification;
    log.end(stopped ? 'stopped' : ok ? 'done' : 'error', stopped ? undefined : text);
    publish(project, { type: 'delegate', id, state: stopped ? 'stopped' : ok ? 'done' : 'error', text: stopped ? undefined : text, stream: '', verification });
    // the run's own working folder is no longer needed once it has ended
    workspace.cleanup();
  };

  // one attempt; a resume Claude Code no longer has is retried once as a new conversation,
  // and a claude that refuses stream input once more as a one-shot run
  const attempt = (resumeId: string | undefined, mode: 'stream' | 'oneshot') => {
    let child: ReturnType<typeof spawnClaude>;
    try {
      child = spawnClaude(claudeCommand().path ?? 'claude', argsFor(mode, resumeId), {
        cwd: workspace.dir,
        env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'DC_PNG_WORKER_KEY' && k !== 'DC_PNG_CALLER_KEY' && !launch.unset.includes(k))), ...launch.env, DC_PROJECTS: PROJECTS_DIR, DC_PROJECT_ARG: 'name' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (e) {
      return finish(false, (e as Error).message);
    }
    child.stdin!.on('error', () => {}); // the process may close its end first
    const write = (text: string): boolean => {
      if (child.stdin!.destroyed || !child.stdin!.writable) return false;
      try {
        child.stdin!.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n');
        return true;
      } catch {
        return false;
      }
    };
    let closeTimer: ReturnType<typeof setTimeout> | undefined;
    let echoGrace: ReturnType<typeof setTimeout> | undefined;
    let closing = false;
    const scheduleClose = () => {
      if (mode !== 'stream' || closing || open().length) return;
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        closing = true;
        try {
          child.stdin!.end();
        } catch {
          // already gone
        }
      }, 400);
    };
    const send = (text: string): SendResult => {
      if (mode === 'oneshot') return queue(text); // no stdin: keep it for the next turn, and say so
      if (!write(interjectNote(text))) {
        const entry = { interject: text, state: 'failed' as const, at: Date.now() };
        log.turn.steps.push(entry);
        log.touch();
        publish(project, { type: 'delegate', id, state: 'progress', interjection: { text, state: 'failed', at: Date.now() } });
        return 'failed';
      }
      const entry = { interject: text, state: 'sent' as const, at: Date.now() };
      log.turn.steps.push(entry);
      interjections.push({ text, entry });
      log.touch();
      publish(project, { type: 'delegate', id, state: 'progress', interjection: { text, state: 'sent', at: Date.now() } });
      // a message arriving while the turn was about to end keeps the process open for its next turn
      closing = false;
      clearTimeout(closeTimer);
      closeTimer = undefined;
      return 'sent';
    };
    currentChild = child;
    currentSend = send;
    clearTimeout(timer);
    timer = setTimeout(() => child.kill('SIGTERM'), 15 * 60 * 1000);
    // the first request goes in as the first user message when the process reads stdin
    if (mode === 'stream') {
      write(promptText);
      // a message that came in while the previous attempt was dying goes into this one too
      for (const it of interjections) if (it.entry.state === 'queued' && write(interjectNote(it.text))) mark(it, 'sent');
    } else if (winText) {
      // Windows one-shot: `claude -p` with no prompt argument reads the prompt from stdin
      child.stdin!.on('error', () => {});
      child.stdin!.end(promptText);
    } else child.stdin!.end(); // one-shot reads its prompt from the arguments; leaving stdin open would wait for EOF
    let buf = '';
    let final = '';
    let stderr = '';
    let session = '';
    let streamBuf = '';
    let streamTimer: ReturnType<typeof setTimeout> | undefined;
    const emitStream = () => {
      streamTimer = undefined;
      if (streamBuf) publish(project, { type: 'delegate', id, state: 'progress', stream: streamBuf });
    };
    const flushStream = () => {
      if (!streamTimer) streamTimer = setTimeout(emitStream, 90);
    };
    const endStream = () => {
      clearTimeout(streamTimer);
      streamTimer = undefined;
      if (streamBuf) {
        streamBuf = '';
        publish(project, { type: 'delegate', id, state: 'progress', stream: '' });
      }
    };
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (chunk: string) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        for (const ev of decodeClaude(line)) {
          if (ev.type === 'session') {
            // kept as soon as it is known: even a stopped or failed run leaves a conversation the next request can continue
            if (session) continue;
            session = ev.id;
            keepConversation(project, { session, prompt: req.prompt, at: Date.now() });
            publish(project, { type: 'delegate', id, state: 'progress', session });
          } else if (ev.type === 'echo') {
            // the CLI echoes a stdin message once it has taken it up: the person's message was read
            for (const it of interjections) if (it.entry.state === 'sent' && ev.text.includes(it.text)) mark(it, 'read');
          } else if (ev.type === 'toolResult') {
            // a tool result: a failure is shown as its own line, and a check's answer is the run's evidence
            const use = toolUses.get(ev.id);
            if (ev.error) {
              const tool = use?.name ?? 'tool';
              const message = ev.text.slice(0, 300) || 'failed';
              log.turn.steps.push({ toolError: { tool, message }, at: Date.now() });
              log.touch();
              publish(project, { type: 'delegate', id, state: 'progress', toolError: { tool, message } });
              if (isCheck(use?.command)) checkFailure = message;
            } else if (use?.name === 'Bash' && isCheck(use.command)) {
              const found = parseCheck(ev.text);
              if (found) lastCheck = found;
            }
          } else if (ev.type === 'streamStart') {
            streamBuf = ev.text;
          } else if (ev.type === 'streamDelta') {
            streamBuf += ev.text;
            flushStream();
          } else if (ev.type === 'blockEnd') {
            // the complete message follows its partial chunks: the answer block is done
            endStream();
          } else if (ev.type === 'say') {
            log.turn.steps.push({ say: ev.text.slice(0, 300), at: Date.now() });
            log.touch();
            publish(project, { type: 'delegate', id, state: 'progress', text: ev.text.slice(0, 300) });
          } else if (ev.type === 'tool') {
            steps++;
            if (ev.id) toolUses.set(ev.id, { name: ev.name, command: typeof ev.input.command === 'string' ? ev.input.command : undefined });
            logDebug('delegate.step', { run: id, tool: ev.name, n: steps });
            const step = describeTool(ev.name, ev.input, ROOT, absDir);
            log.turn.steps.push({ step, at: Date.now() });
            if (step.changed && !log.turn.files.includes(step.changed)) log.turn.files.push(step.changed);
            log.touch();
            publish(project, { type: 'delegate', id, state: 'progress', step });
          } else if (ev.type === 'result') {
            if (ev.text) final = final ? `${final}\n\n${ev.text}` : ev.text;
            if (ev.error) stderr += ev.text;
            if (mode === 'stream') {
              if (!open().length) scheduleClose();
              else {
                // a CLI that does not echo still took the message (it would not finish while holding it)
                clearTimeout(echoGrace);
                echoGrace = setTimeout(() => {
                  for (const it of interjections) if (it.entry.state === 'sent') mark(it, 'read');
                  scheduleClose();
                }, 3000);
              }
            }
          }
        }
      }
    });
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (c: string) => {
      stderr += c;
    });
    child.on('error', (e) => finish(false, e.message));
    child.on('close', (code) => {
      clearTimeout(closeTimer);
      clearTimeout(echoGrace);
      clearTimeout(streamTimer);
      streamTimer = undefined;
      const why = stderr || final || `claude exited with ${code}`;
      const resuming = !!resumeId && !session && !stopped && resumeLost(why);
      const fallback = mode === 'stream' && !session && !stopped && /--input-format|input format|stream-json/i.test(why);
      if (currentChild === child) {
        currentChild = null;
        currentSend = null;
      }
      if (resuming || fallback) {
        // this attempt is replaced: what came in meanwhile waits for the next one instead of failing
        for (const it of open().filter((x) => x.entry.state === 'sent')) mark(it, 'queued');
        if (resuming) {
          logWarn('delegate.resumeLost', { run: id, project });
          forgetConversation(project);
          log.turn.continued = false;
          publish(project, { type: 'delegate', id, state: 'progress', continued: false });
          return attempt(undefined, mode);
        }
        logWarn('delegate.streamUnsupported', { run: id, project });
        return attempt(resumeId, 'oneshot');
      }
      // messages written but never echoed did not reach the agent
      for (const it of open().filter((x) => x.entry.state === 'sent')) mark(it, 'failed');
      const queued = open().filter((x) => x.entry.state === 'queued');
      if (code === 0) {
        if (session) keepConversation(project, { session, prompt: req.prompt, at: Date.now() });
        // a one-shot claude cannot take a mid-run message: the queued ones are the next turn
        if (queued.length && !stopped) for (const it of queued) mark(it, 'read');
        finish(true, final || 'Done.');
        if (queued.length && !stopped) {
          setTimeout(() => {
            startDelegate(project, { prompt: queued.map((it) => it.text).join('\n\n'), source: req.source, ...(session ? { resume: session } : {}) }, kind, lang, imageOn);
          }, 50);
        }
        return;
      }
      finish(false, why.slice(0, 800));
    });
  };
  attempt(resume, 'stream');
  return id;
}
