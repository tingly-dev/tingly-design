import { experimentalOn } from './experimental';
import { readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AgentSession, acquireLease, approvalsFor, agentBrief, agentFolderName, agentMakesImages, agentSkillName, claudeControlResponse, userClaudeCarry, leaseTtl, liveLeases, nextLeaseExpiry, parseConversation, releaseLease, renewLease, RUNS_FILE, sessionFor, type AgentAsk, type AgentBrief, type AgentDecision, type AgentLease, type AgentLeases, type AgentLaunchMode, type AgentSessionEffect, type AgentSessionInput, type AgentTimer, type Conversation, type InterjectionState, type ProjectKind, type UserClaudeCarry } from '@dc/core';
import type { Language } from '@dc/i18n';
import { replyLanguage } from './i18n';
import { PROJECTS_DIR, ROOT } from './layout';
import { linkedProjects, projectDir, readRefs, projectsIn, subsIn, type Reference } from './store';
import { publish } from './hub';
import { logDebug, logInfo, logWarn } from './log';
import { aiResolved, claudeLaunch } from './aiconfig';
import { spawnClaude, claudeCommand } from './claudeBin';
import { recordTurn } from './transcript';
import { createAgentWorkspace } from './agentWorkspace';
import { fileDocOf } from './store/fileDocs';

/**
 * The slow agent: Claude Code, run headless in this repository (or the
 * bundle folder), where it finds .claude/skills and scripts/.
 *
 * This file is the I/O around it: the words come from core's agentBrief, the turn's rules
 * (attempts, messages sent into it, its record and events) from core's AgentSession
 * (.design/agent-host-integration.md); here are the process, the files and the timers.
 *
 * It edits the canvas files directly with its own tools. It never talks to
 * the editor: the file watcher notices each write and every open editor
 * re-renders, exactly as it would for an edit made in a terminal.
 */

/** What a run on a file opened on its own is told: where the one tab really is, and that nothing beside it is its to read. */
function fileDocNote(file: string): string {
  return `This doc's only tab, tabs/file.md, is the Markdown file ${file}: read and edit that file directly (tabs/file.md does not exist in the doc's folder). You are allowed this one file only: do not read, list or write anything else in its folder, and add no files beside it.`;
}

export function claudeAvailable(): boolean {
  return claudeCommand().path !== null;
}

type SendResult = InterjectionState;

/** Running Claude Code processes by run id, stopped with the server. One run may try more than once. */
interface Run {
  project: string;
  stop: () => void;
  /** write a message into this run; 'queued' while an attempt is between processes, or when its claude takes no stream input */
  send: (text: string) => SendResult;
  /** answer a request the agent made; false when it no longer waits */
  respond: (requestId: string, decision: AgentDecision) => boolean;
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

/**
 * Answer a request the agent made in a running turn (.design/agent-host-integration.md): the person
 * allows or refuses a tool it was not given. False when the run or the request is gone.
 */
export function delegateRespond(project: string, id: string, requestId: string, decision: AgentDecision): boolean {
  const c = children.get(id);
  if (!c || c.project !== project) return false;
  return c.respond(requestId, decision);
}

/** Which projects have a delegate running (or a host's agent holding a lease), so file changes can be credited to it. */
export const activeDelegates = new Map<string, number>();

/** Count a run in (or out, after the grace that lets the watcher credit its last writes). */
function busyIn(project: string): void {
  activeDelegates.set(project, (activeDelegates.get(project) ?? 0) + 1);
}
function busyOut(project: string): void {
  // a new run may start during the grace period, so decrement the current count, not a captured one
  setTimeout(() => {
    const n = (activeDelegates.get(project) ?? 1) - 1;
    if (n <= 0) activeDelegates.delete(project);
    else activeDelegates.set(project, n);
  }, 1500);
}

// ---------------------------------------------------------------- a host's agent: leases and briefs

/** Leases held by hosts' agents, per project (core's agentLease rules). */
const leases = new Map<string, AgentLeases>();
const leaseTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Whether a host's agent holds the project now. */
export function leaseHeld(project: string): boolean {
  return liveLeases(leases.get(project), Date.now()).length > 0;
}

/** Set the project's state and its expiry timer; a lease that ran out frees the project. */
function keepLeases(project: string, next: AgentLeases): void {
  const before = leases.get(project)?.leases.length ?? 0;
  leases.set(project, next);
  clearTimeout(leaseTimers.get(project));
  const at = nextLeaseExpiry(next, Date.now());
  if (at !== null) leaseTimers.set(project, setTimeout(() => keepLeases(project, { leases: liveLeases(leases.get(project), Date.now()) }), at - Date.now() + 5));
  const after = next.leases.length;
  for (let i = after; i < before; i++) busyOut(project);
}

/** Take the project for a host's agent; null while anyone else works on it. */
export function takeLease(project: string, participant: unknown, ttl: unknown): AgentLease | null {
  const answer = acquireLease(leases.get(project), { id: randomUUID().slice(0, 8), participant: participant as { id?: unknown; name?: unknown } | null, ttlMs: leaseTtl(ttl), now: Date.now(), busy: [...children.values()].some((c) => c.project === project) });
  if (!('lease' in answer)) return keepLeases(project, answer.state), null;
  busyIn(project);
  keepLeases(project, answer.state);
  logInfo('agent.lease', { project, lease: answer.lease.id, holder: answer.lease.participant.id });
  return answer.lease;
}

export function extendLease(project: string, id: string, ttl: unknown): AgentLease | null {
  const { state, lease } = renewLease(leases.get(project), id, leaseTtl(ttl), Date.now());
  keepLeases(project, state);
  return lease;
}

export function giveBackLease(project: string, id: string): boolean {
  const { state, released } = releaseLease(leases.get(project), id, Date.now());
  keepLeases(project, state);
  if (released) logInfo('agent.leaseReleased', { project, lease: id });
  return released;
}

/**
 * The brief a host's own agent starts with: the same words as a built-in run, for an agent that has
 * the project and the skills but none of this server's scripts or command line.
 */
export function hostBrief(project: string, ask: AgentAsk, kind: ProjectKind, lang: Language): AgentBrief & { dir: string; addDirs: string[] } {
  const dir = projectDir(project);
  const skills = join(ROOT, '.claude', 'skills');
  const brief = agentBrief({ kind, project, dir, absProject: dir, skillFile: join(skills, agentSkillName(kind), 'SKILL.md'), ask, replyLanguage: replyLanguage(lang), kindTools: false, newProject: false, images: false, cli: null, readDirs: bothForms([skills]), writeDirs: bothForms([dir]).filter((d) => d !== dir), denyDirs: bothForms([skills]) });
  // the host starts its agent with these and keeps `scope` on every request (.design/agent-scope.md)
  return { ...brief, dir, addDirs: [skills] };
}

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
export function referenceArgs(own: string, refs: Reference[]): { note: string; dirs: string[]; closed: string[] } {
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
    closed,
  };
}

/** The projects of their own inside this project's folder: Claude is told they are not this project's files. */
function subNote(abs: string): string {
  const subs = subsIn(abs);
  if (!subs.length) return '';
  const lines = subs.map((m) => `- ${m.dir}/ (${agentFolderName(m.kind)})`);
  return `Sub-projects. These folders inside this project are projects of their own, drawn separately and used as artifacts elsewhere. Their files are not this project's files: do not list, check or edit them as part of this work, and touch one only when the request is about it.\n${lines.join('\n')}`;
}


/** Each folder or file as given and, when a link leads elsewhere, as it really is (one that cannot be read stays as given). */
export function bothForms(dirs: string[]): string[] {
  const out = new Set<string>();
  for (const d of dirs) {
    out.add(d);
    try {
      out.add(realpathSync(d));
    } catch {
      // not there (yet): nothing to resolve
    }
  }
  return [...out];
}

/**
 * The folders of a delegated run's boundary: it changes the project's folder (and a linked project's
 * real one), reads the format references and the references, and never changes a referenced project,
 * the format references or the product's own source.
 */
export function scopeFolders(absProject: string, skills: string, refs: { dirs: string[]; closed: string[] }, linked?: string): { readDirs: string[]; writeDirs: string[]; denyDirs: string[] } {
  const deny = [...refs.closed, skills];
  // the product's own source, should a project ever sit inside the repository
  for (const d of ['apps', 'packages', 'scripts', 'e2e', 'evals', '.design', '.claude', 'docs', 'site']) {
    const p = join(ROOT, d);
    if (absProject !== p && !absProject.startsWith(p + sep)) deny.push(p);
  }
  // Claude Code matches a rule against the path with links resolved: each folder goes in as given and as it really is
  return { readDirs: bothForms([skills, ...refs.dirs]), writeDirs: bothForms([absProject, ...(linked ? [linked] : [])]).filter((d) => d !== absProject), denyDirs: bothForms(deny) };
}

/** The person's Claude Code folder, where their settings and global CLAUDE.md are. */
const claudeHome = (env: NodeJS.ProcessEnv): string => env.CLAUDE_CONFIG_DIR || join(env.HOME || env.USERPROFILE || homedir(), '.claude');

const readText = (file: string): string => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

/**
 * What a run takes from the person's own Claude Code setup, which it no longer loads itself
 * (core's `userClaudeCarry`), and their global CLAUDE.md when they asked for it to apply.
 */
export function claudeUserSetup(env: NodeJS.ProcessEnv, ownConnection: boolean, seeGlobal: boolean): UserClaudeCarry & { memory: string } {
  const dir = claudeHome(env);
  return { ...userClaudeCarry(readText(join(dir, 'settings.json')), ownConnection), memory: seeGlobal ? readText(join(dir, 'CLAUDE.md')).trim() : '' };
}

/** The environment of a run: this server's, the person's settings' over it, the chosen connection over both. */
export function claudeRunEnv(env: NodeJS.ProcessEnv, user: { env: Record<string, string> }, launch: { env: Record<string, string>; unset: string[] }): NodeJS.ProcessEnv {
  const drop = new Set(['DC_PNG_WORKER_KEY', 'DC_PNG_CALLER_KEY', ...launch.unset]);
  return { ...Object.fromEntries(Object.entries(env).filter(([k]) => !drop.has(k))), ...user.env, ...launch.env };
}

/**
 * Claude Code's options for a brief's file boundary (.design/agent-scope.md): `default` permission mode,
 * only the brief's tools, its edit rules and denials, and every folder it may read added. The folder
 * Claude Code runs in is the run's own and is not part of it.
 */
export function claudeScopeArgs(brief: Pick<AgentBrief, 'settingSources' | 'permissionMode' | 'tools' | 'allowedTools' | 'disallowedTools' | 'scope'>, absProject: string): string[] {
  const dirs = [...new Set([absProject, ...brief.scope.write, ...brief.scope.read])];
  return [
    // no settings file of anyone's: its permission rules and hooks would widen the boundary
    `--setting-sources=${brief.settingSources}`,
    '--permission-mode',
    brief.permissionMode,
    // only the file tools (and the shell for the exact commands) exist in the run
    '--tools',
    brief.tools.join(','),
    // one comma-joined list: Claude Code splits it outside parentheses, so a folder's comma or space stays in its rule
    ...(brief.allowedTools.length ? ['--allowedTools', brief.allowedTools.join(',')] : []),
    ...(brief.disallowedTools.length ? ['--disallowedTools', brief.disallowedTools.join(',')] : []),
    ...dirs.flatMap((d) => ['--add-dir', d]),
  ];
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
  // a Markdown file opened on its own: the doc's own folder and that one file, never the file's folder (store/fileDocs.ts)
  const fileDoc = fileDocOf(project);
  const images = !fileDoc && imageOn && agentMakesImages(kind);
  const refs = fileDoc ? { dirs: [], closed: [], note: '' } : referenceArgs(absProject, readRefs(project));
  // soundtrack scores are in trial: only while they are on does the run hear of them (`.design/music-score.md` §12)
  const scoreNote = !fileDoc && kind === 'motion' && experimentalOn.score() ? `Soundtrack: this deployment can play music you write as a score. For background music under the piece, read ${join(ROOT, '.claude', 'skills', 'motion', 'reference', 'score.md')} first, then write scores/<id>.score.json and add it to motion.json's audio as a clip whose src is that file. Without a request for music, do not add any.` : '';
  const notes = fileDoc ? [fileDocNote(fileDoc.file)] : [refs.note, subNote(absProject), scoreNote];
  // the run's file boundary (.design/agent-scope.md): it changes only this project's folder (and a file doc's one file) and reads only what it is given
  const folders = scopeFolders(absProject, join(ROOT, '.claude', 'skills'), refs, fileDoc ? undefined : linkedProjects().get(project));
  const brief = agentBrief({ kind, project, dir, absProject, skillFile, ask: req, replyLanguage: replyLanguage(lang), notes, kindTools: true, newProject: !fileDoc, images, cli, ...folders, ...(fileDoc ? { files: bothForms([fileDoc.file]) } : {}) });
  const promptText = brief.prompt;

  // On Windows cmd.exe cannot carry the multi-line prompt or system prompt in an argument: the prompt goes on
  // stdin and the system prompt in a file (.design/claude-locate.md §3.1). Elsewhere the one-shot argv form is
  // unchanged; streaming input always takes the prompt on stdin.
  const winText = process.platform === 'win32';
  const seeGlobal = aiResolved().claude.seeGlobalConfig;
  const launch = claudeLaunch();
  const user = claudeUserSetup(process.env, launch.own, seeGlobal);
  // the person's global instructions, when they asked for them: with no setting source loaded they go in by hand
  const systemText = user.memory ? `${brief.systemPrompt}\n\nThe person's own global instructions (their CLAUDE.md):\n${user.memory}` : brief.systemPrompt;
  let systemFile: string | null = null;
  // a CLAUDE.md can be longer than one argument may be, so it rides in the file too
  if (winText || user.memory) {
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
    ...claudeScopeArgs(brief, absProject),
    systemFile ? '--append-system-prompt-file' : '--append-system-prompt',
    systemFile ?? systemText,
  ];
  // a clean run by default: no CLAUDE.md, skills, plugins or MCP servers. The settings dialog can hand them back.
  if (!seeGlobal) args.push('--safe-mode');
  const model = launch.model || user.model;
  if (model) args.push('--model', model);
  // only the commands that produce credentials, in a file outside the run's folder: a command line is readable by others
  let settingsFile: string | null = null;
  if (user.settings) {
    try {
      settingsFile = join(tmpdir(), `dc-claude-settings-${randomUUID()}.json`);
      writeFileSync(settingsFile, JSON.stringify(user.settings), { encoding: 'utf8', mode: 0o600 });
      args.push('--settings', settingsFile);
    } catch {
      settingsFile = null;
    }
  }
  const argsFor = (mode: 'stream' | 'oneshot', resumeId: string | undefined) => {
    const a = [...args];
    // Windows one-shot reads the prompt from stdin; elsewhere it rides on the command line
    if (mode === 'oneshot' && !winText) a.splice(1, 0, promptText);
    else if (mode === 'stream') {
      a.push('--input-format', 'stream-json', '--replay-user-messages', '--include-partial-messages');
      // someone watches a request from the editor: a tool the run was not given asks them instead of failing (.design/agent-host-integration.md)
      if (approvalsFor(source) === 'ask') a.push('--permission-prompt-tool', 'stdio');
    }
    if (resumeId) a.push('--resume', resumeId);
    return a;
  };

  // the project's conversation is continued unless the request asks for a new one
  const resume = sessionFor(req, readConversation(project));
  const source = req.source === 'cli' || req.source === 'mcp' ? req.source : 'editor';
  const started = Date.now();
  // the turn's rules (attempts, messages sent into it, its record and events) are core's; this is only the I/O
  const session = new AgentSession({ id, prompt: req.prompt, source, resume, startedAt: started, root: ROOT, dir: resolve(ROOT, dir), driver: 'stdin', scope: brief.scope });
  const meta = { run: id, project, kind, model: model || 'default', promptChars: req.prompt.length, attachments: req.attachments?.length ?? 0, continued: !!resume };
  busyIn(project);

  let child: ReturnType<typeof spawnClaude> | null = null;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let recordTimer: ReturnType<typeof setTimeout> | undefined;
  const timers = new Map<AgentTimer, ReturnType<typeof setTimeout>>();

  /** The project's latest report, when an open editor has written one. */
  const readRuns = (): unknown => {
    try {
      return JSON.parse(readFileSync(join(absProject, RUNS_FILE), 'utf8'));
    } catch {
      return null;
    }
  };
  /** Write a user message (or, `asUser` false, a raw stream-json line such as a control response) into the process. */
  const write = (text: string, asUser = true): boolean => {
    const stdin = child?.stdin;
    if (!stdin || stdin.destroyed || !stdin.writable) return false;
    try {
      stdin.write((asUser ? JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) : text) + '\n');
      return true;
    } catch {
      return false;
    }
  };
  const step = (input: AgentSessionInput): void => {
    for (const e of session.step(input)) apply(e);
  };
  const apply = (e: AgentSessionEffect): void => {
    switch (e.type) {
      case 'launch':
        return attempt(e.resume, e.mode);
      case 'send':
        return step({ type: 'delivery', ref: e.ref, ok: write(e.text), now: Date.now() });
      case 'halt':
        child?.kill('SIGTERM');
        return;
      case 'respond':
        write(claudeControlResponse(e.requestId, e.decision, e.input), false);
        return;
      case 'endInput':
        try {
          child?.stdin?.end();
        } catch {
          // already gone
        }
        return;
      case 'timer':
        clearTimeout(timers.get(e.name));
        timers.set(e.name, setTimeout(() => (timers.delete(e.name), step({ type: 'timer', name: e.name, now: Date.now() })), e.ms));
        return;
      case 'cancel':
        clearTimeout(timers.get(e.name));
        timers.delete(e.name);
        return;
      case 'publish':
        return publish(project, e.event);
      case 'record':
        // written at once when it starts and ends, else at most once a second: steps of a long run make a turn large
        if (e.now) {
          clearTimeout(recordTimer);
          recordTimer = undefined;
          recordTurn(project, session.turn);
        } else if (!recordTimer) {
          recordTimer = setTimeout(() => {
            recordTimer = undefined;
            recordTurn(project, session.turn);
          }, 1000);
        }
        return;
      case 'keep':
        return keepConversation(project, e.conversation);
      case 'forget':
        return forgetConversation(project);
      case 'log': {
        const fields = { ...meta, ...e.fields };
        if (e.level === 'warn') logWarn(e.event, fields);
        else if (e.level === 'info') logInfo(e.event, fields);
        else logDebug(e.event, fields);
        return;
      }
      case 'next': {
        const next: DelegateRequest = { prompt: e.prompt, source: e.source, ...(e.resume ? { resume: e.resume } : {}) };
        setTimeout(() => startDelegate(project, next, kind, lang, imageOn), 50);
        return;
      }
      case 'ended':
        clearTimeout(timeout);
        children.delete(id);
        for (const file of [systemFile, settingsFile]) {
          if (!file) continue;
          try {
            rmSync(file, { force: true });
          } catch {
            // a leftover file in the system temp folder is harmless
          }
        }
        // keep this run counted until the watcher has credited its last writes
        busyOut(project);
        // the run's own working folder is no longer needed once it has ended
        workspace.cleanup();
        return;
    }
  };

  // one attempt of the turn: a retry (a lost conversation, a claude that takes no stream input) starts another
  const attempt = (resumeId: string | undefined, mode: AgentLaunchMode) => {
    let c: ReturnType<typeof spawnClaude>;
    try {
      c = spawnClaude(claudeCommand().path ?? 'claude', argsFor(mode, resumeId), {
        cwd: workspace.dir,
        env: { ...claudeRunEnv(process.env, user, launch), DC_PROJECTS: PROJECTS_DIR, DC_PROJECT_ARG: 'name' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (e) {
      return step({ type: 'exit', ok: false, stderr: (e as Error).message, runs: readRuns(), fatal: true, now: Date.now() });
    }
    child = c;
    c.stdin!.on('error', () => {}); // the process may close its end first
    clearTimeout(timeout);
    timeout = setTimeout(() => c.kill('SIGTERM'), 15 * 60 * 1000);
    // the first request goes in as the first user message when the process reads stdin
    if (mode === 'stream') write(promptText);
    else if (winText) c.stdin!.end(promptText); // Windows one-shot: `claude -p` with no prompt argument reads the prompt from stdin
    else c.stdin!.end(); // one-shot reads its prompt from the arguments; leaving stdin open would wait for EOF
    step({ type: 'launched', now: Date.now() });
    let buf = '';
    let stderr = '';
    c.stdout!.setEncoding('utf8');
    c.stdout!.on('data', (chunk: string) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) step({ type: 'line', line, now: Date.now() });
      }
    });
    c.stderr!.setEncoding('utf8');
    c.stderr!.on('data', (s: string) => {
      stderr += s;
    });
    c.on('error', (e) => step({ type: 'exit', ok: false, stderr: e.message, runs: readRuns(), fatal: true, now: Date.now() }));
    c.on('close', (code) => {
      if (child === c) child = null;
      step({ type: 'exit', ok: code === 0, stderr, code, runs: readRuns(), now: Date.now() });
    });
  };

  children.set(id, {
    project,
    stop: () => step({ type: 'stop', now: Date.now() }),
    respond: (requestId, decision) => {
      if (!session.isPending(requestId)) return false;
      step({ type: 'respond', requestId, decision, now: Date.now() });
      return true;
    },
    send: (text) => {
      const ref = session.interjectionCount;
      step({ type: 'interject', text, live: child !== null, now: Date.now() });
      return session.interjectionState(ref) ?? 'failed';
    },
  });
  step({ type: 'start', now: started });
  return id;
}
