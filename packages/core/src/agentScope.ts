/**
 * The file boundary of one agent run (.design/agent-scope.md): which folders it may read, which it
 * may change, and what that becomes for Claude Code (`--tools`, `--allowedTools`, `--disallowedTools`,
 * `--permission-mode`) and for the session's answer to a tool the agent asks to use. Pure: no I/O, no
 * `node:path`, so the Go backend runs the same rules through Goja.
 *
 * The rule: an edit is allowed only inside a `write` folder (and outside every `deny` folder), a read
 * only inside a `read` or `write` folder. Only paths are bounded: every other tool of Claude Code
 * (the shell, the web, to-dos, subagents) is the run's as in an ordinary session. A file tool asking
 * for a path outside is refused before anyone is asked, and so is a shell command Claude Code itself
 * stops to ask about (it asks only when the command reaches outside the folders it was given): an
 * approval never widens the boundary.
 */

/** Absolute folders (and single files). `write` folders are readable too. */
export interface AgentScope {
  read: string[];
  write: string[];
  /** folders inside a readable one that must never change (references, the format references) */
  deny?: string[];
  /**
   * Single files the run may read and change, and nothing else beside them: a file opened on its own
   * (a standalone Markdown file). Matched exactly, never as its folder; a backend lists each file both
   * as given and with links resolved, as for folders.
   */
  files?: string[];
}

/** The built-in tools a run has (Claude Code's `--tools`): its whole default set. */
export const AGENT_TOOL_SET = ['default'];

/**
 * Tools a run may use without asking whatever they are given: they name no file a rule could bound. The
 * shell is not one of them: a bare `Bash` rule would also skip Claude Code's own check of the paths a
 * command names, which is what keeps a shell inside the run's folders (measured, `agentScopeClaude.test.ts`).
 */
export const AGENT_OPEN_TOOLS = ['WebFetch', 'WebSearch'];

/** Tools that only read files, and the input fields that name what they read. */
const READERS: Record<string, string[]> = { Read: ['file_path'], Glob: ['path'], Grep: ['path'], LS: ['path'], NotebookRead: ['notebook_path'] };
/** Tools that change files. */
const WRITERS: Record<string, string[]> = { Edit: ['file_path'], Write: ['file_path'], MultiEdit: ['file_path'], NotebookEdit: ['notebook_path'] };
/** Shells: Claude Code runs a command on its own when the paths it names are inside the run's folders, and asks otherwise. */
const SHELLS = new Set(['Bash', 'PowerShell']);
/** Tools that wait for the person by nature: still put to them, never answered by a rule. */
const PERSON = new Set(['AskUserQuestion', 'ExitPlanMode']);

/**
 * An absolute path with `.` and `..` resolved and `/` separators (a Windows drive lowercased), or null
 * when it is not absolute (relative, `~`), climbs above the root, or holds a NUL.
 */
export function scopePath(p: unknown): string | null {
  if (typeof p !== 'string' || !p || p.includes('\0')) return null;
  let s = p.replace(/\\/g, '/');
  let drive = '';
  const m = /^([A-Za-z]):\//.exec(s);
  if (m) {
    drive = m[1]!.toLowerCase() + ':';
    s = s.slice(2);
  } else if (s.startsWith('//')) return null; // a UNC share: not a folder we can bound
  else if (!s.startsWith('/')) return null;
  const out: string[] = [];
  for (const part of s.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!out.length) return null;
      out.pop();
    } else out.push(part);
  }
  const abs = `${drive}/${out.join('/')}`;
  return drive ? abs.toLowerCase() : abs;
}

const within = (p: string, root: string): boolean => p === root || p.startsWith(root.endsWith('/') ? root : root + '/');
const roots = (dirs: string[] | undefined): string[] => (dirs ?? []).map(scopePath).filter((d): d is string => !!d && d !== '/');

/** Characters Claude Code's rule syntax reads as a pattern or a bracket: a folder holding one gets no rule. */
const UNSAFE = /[()*?[\]{}\n\r]/;

/**
 * A folder (`//abs/**`) or one file (`//abs`, `file`) as Claude Code's absolute-path rule writes it (a
 * drive `c:/x` as `//c/x`), or null when it cannot.
 */
function ruleOf(tool: 'Edit' | 'Read', path: string, file = false): string | null {
  const p = scopePath(path);
  if (!p || p === '/' || UNSAFE.test(p)) return null;
  const posix = /^[a-z]:\//.test(p) ? `/${p[0]}${p.slice(2)}` : p;
  return `${tool}(/${posix}${file ? '' : '/**'})`;
}

/**
 * Claude Code's options for a scope: an edit rule per `write` folder, a read and an edit rule per single
 * file (it is in no added folder), a denial per `deny` folder; reads of folders follow `--add-dir`.
 */
export function scopeRules(scope: AgentScope): { tools: string[]; allow: string[]; deny: string[]; permissionMode: 'default' } {
  const rules = [...scope.write.map((d) => ruleOf('Edit', d)), ...(scope.files ?? []).flatMap((f) => [ruleOf('Read', f, true), ruleOf('Edit', f, true)])];
  const allow = [...new Set(rules.filter((r): r is string => !!r))];
  const deny = [...new Set((scope.deny ?? []).map((d) => ruleOf('Edit', d)).filter((r): r is string => !!r))];
  // `default`, never `acceptEdits`: that mode accepts edits in every added folder (references and skills too)
  return { tools: AGENT_TOOL_SET, allow, deny, permissionMode: 'default' };
}

/**
 * Where a request falls: inside the boundary (the person may answer; `auto` when no one needs to, the
 * tool being open to every run), or refused with why.
 */
export type ScopeVerdict = { inside: true; auto?: true } | { inside: false; why: 'outside' | 'unbounded' };

/** What Claude Code said about why it asks (its `can_use_tool` request), when the runner passes it on. */
export interface AskWhy {
  /** the path that made it ask (`blocked_path`): outside every folder it was given */
  blockedPath?: string;
  /** `decision_reason_type`: `other` for a command whose reach it cannot read (an interpreter, a network call, a script) */
  reasonType?: string;
}

/**
 * How a tool call Claude Code stops to ask about is answered (.design/agent-scope.md). Only paths are
 * bounded:
 * - a file tool is judged by the paths it names; without a scope nothing about files can be guaranteed;
 * - a shell command that names a path outside (`blockedPath`) is refused; one Claude Code only cannot
 *   read (`reasonType: 'other'`, no path) runs, as every tool but the path rules is open; a shell ask
 *   that says neither is refused, since nothing shows it stays inside;
 * - a tool for the person (a question, a plan) is put to them; any other tool (web, MCP) runs.
 */
export function scopeVerdict(scope: AgentScope | undefined, tool: string | undefined, input: unknown, why: AskWhy = {}): ScopeVerdict {
  const name = tool ?? '';
  if (SHELLS.has(name)) {
    if (why.blockedPath) return { inside: false, why: 'outside' };
    return why.reasonType === 'other' ? { inside: true, auto: true } : { inside: false, why: 'unbounded' };
  }
  if (PERSON.has(name)) return { inside: true };
  const fields = READERS[name] ?? WRITERS[name];
  if (!fields) return { inside: true, auto: true };
  if (!scope) return { inside: false, why: 'unbounded' };
  const args = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const named = fields.map((f) => args[f]).filter((v) => v !== undefined);
  // a pattern that climbs (`../x/*`) reads where its folder does not say
  // (Glob's `pattern` and Grep's `glob` are paths; Grep's `pattern` is a search, not a path)
  for (const f of name === 'Glob' ? ['pattern'] : name === 'Grep' ? ['glob'] : []) if (typeof args[f] === 'string' && /(^|[\\/])\.\.([\\/]|$)/.test(args[f] as string)) return { inside: false, why: 'unbounded' };
  // Glob's pattern may itself be absolute: its folder part is what it reads
  if (name === 'Glob' && typeof args.pattern === 'string' && /^([A-Za-z]:)?[\\/]|^~/.test(args.pattern)) named.push(globBase(args.pattern));
  // a call that names no path reads the run's own folder, which no scope lists: nothing to answer for
  if (!named.length) return { inside: false, why: 'unbounded' };
  const write = roots(scope.write);
  const allowed = WRITERS[name] ? write : [...write, ...roots(scope.read)];
  const deny = WRITERS[name] ? roots(scope.deny) : [];
  // a single file is itself only: Glob and LS list a folder, so a file grant never answers for them
  const files = name === 'Glob' || name === 'LS' ? [] : roots(scope.files);
  for (const v of named) {
    const p = scopePath(v);
    if (!p) return { inside: false, why: 'unbounded' };
    if ((!allowed.some((r) => within(p, r)) && !files.includes(p)) || deny.some((r) => within(p, r))) return { inside: false, why: 'outside' };
  }
  return { inside: true };
}

/** The folders of an absolute glob before its first pattern character (`/a/b/*.md` → `/a/b`). */
function globBase(pattern: string): string {
  const parts = pattern.replace(/\\/g, '/').split('/');
  const i = parts.findIndex((s) => /[*?[\]{}]/.test(s));
  return (i < 0 ? parts : parts.slice(0, i)).join('/') || '/';
}

/** The words the agent is told when a request is refused for the boundary (model-facing, English). */
export const SCOPE_REFUSAL = {
  outside: 'Outside this project: this run may change only the project folder and read only its added folders.',
  unbounded: 'Not allowed in this run: it reaches files outside the folders this run may use, or its reach cannot be bounded to them.',
} as const;
