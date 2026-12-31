/**
 * The conversation a project keeps (.design/chat-panel.md, .design/chat-transcript.md): one turn per
 * request, and in each turn its record as Tingly Box's transcript entries (`@tingly/transcript`'s
 * protocol, Claude Code's stream-json one row per message, call, result, thought, request and answer),
 * so the chat draws it with the same component Tingly Box's Projects does. The server appends a line
 * per update to `.transcript.jsonl`, local to this machine; a turn's last line wins. A line written
 * before the record took this shape (`steps`) is upgraded when it is read. Pure rules here; the file
 * and the processes are the server's.
 */
import { shownPath, type AgentStep, type ToolInput } from './activity';
import type { Verification } from './runs';
import type { AgentDecision, AgentRequest } from './agentDecode';

/**
 * A message the person sent into a turn after it started (a chat interjection):
 * `queued` waits for the next turn (a claude that cannot take stdin), `sent`
 * was written into the running process and is read at its next safe point,
 * `read` is the CLI's own echo of it, and `failed` never reached the agent.
 * See .design/chat-interject.md.
 */
export type InterjectionState = 'queued' | 'sent' | 'read' | 'failed';

/**
 * One row of a turn's record, in Tingly Box's `TranscriptEntry` shape (`@tingly/transcript` model.ts):
 * kind unset is a message (`role` says whose); otherwise `thinking`, `tool_use`, `tool_result`,
 * `approval_request`/`_response`, `ask_request`/`_response`, `command` (a new conversation began),
 * or one of Design's own kinds (`design.*`), which the chat draws itself. `request_id` pairs a call
 * with its result and a request with its answer.
 *
 * Three fields are Design's own, read by the editor and ignored by the transcript: `step` (a call as
 * the run feed and the canvas pointers read it), `request` and `decision` (a request and its answer
 * whole, for the cards that answer it).
 */
export interface TranscriptEntry {
  role?: 'user' | 'assistant';
  kind?: string;
  content: string;
  id?: string;
  request_id?: string;
  payload?: unknown;
  /** where a message sent into a running turn stands */
  delivery?: InterjectionState;
  /** a rule answered the request, not the person */
  auto?: boolean;
  /** a long input or output was cut */
  clipped?: boolean;
  /** ISO time */
  timestamp: string;
  step?: AgentStep;
  request?: AgentRequest;
  decision?: AgentDecision & { id: string };
}

/** Design's own entry kind: a run cut short in the record (`payload.count` entries left out). */
export const OMITTED_KIND = 'design.omitted';

/** Design's own entry kind: the permission mode asked for could not be had (`payload.asked`), so the run went on in `payload.mode`. */
export const MODE_FALLBACK_KIND = 'design.modeFallback';

export interface Turn {
  id: string;
  /** who ran it: Claude Code */
  agent: 'claude';
  prompt: string;
  /** where the request came from */
  source: 'editor' | 'cli' | 'mcp';
  state: 'running' | 'done' | 'error' | 'stopped';
  /** Claude Code: continued the project's conversation (true) or began a new one (false) */
  continued?: boolean;
  startedAt: number;
  endedAt?: number;
  /** the record, in order: the person's words first */
  entries: TranscriptEntry[];
  /** the agent's final words */
  answer?: string;
  /** whether the run checked what it drew, and what that check found */
  verification?: Verification;
  /** project files the turn changed, in the order it first touched them */
  files: string[];
}

/** What is kept: the most recent turns, each with its entries and words cut to a size. */
export const TRANSCRIPT_LIMITS = {
  turns: 200,
  entries: 600,
  /** the person's words, a reply, the answer */
  text: 4000,
  /** a call's input, per field */
  input: 1000,
  /** what a call gave back */
  result: 2000,
  /** a thought */
  thinking: 2000,
} as const;

export const iso = (ms: number): string => new Date(ms).toISOString();

const cut = (s: string, n: number): [string, boolean] => (s.length > n ? [s.slice(0, n), true] : [s, false]);

/** The person's words that open a turn. */
export const promptEntry = (turnId: string, prompt: string, at: number): TranscriptEntry => ({ role: 'user', content: cut(prompt, TRANSCRIPT_LIMITS.text)[0], id: `turn:${turnId}`, timestamp: iso(at) });

/** The divider a turn that began a new conversation opens with: the agent remembers nothing above it. */
export const newConversationEntry = (at: number): TranscriptEntry => ({ kind: 'command', content: 'clear', payload: { name: 'clear', state: 'ok' }, timestamp: iso(at) });

export const sayEntry = (text: string, at: number): TranscriptEntry => ({ role: 'assistant', content: cut(text, TRANSCRIPT_LIMITS.text)[0], timestamp: iso(at) });

/** The turn's final answer, when it says more than the last reply (the run card shows it only as the result). */
export const answerEntry = (turnId: string, text: string, at: number): TranscriptEntry => ({ ...sayEntry(text, at), id: `turn:${turnId}:answer` });

export function thinkingEntry(text: string, at: number): TranscriptEntry {
  const [content, clipped] = cut(text, TRANSCRIPT_LIMITS.thinking);
  return { kind: 'thinking', content, ...(clipped ? { clipped } : {}), timestamp: iso(at) };
}

/**
 * A tool call. Its input is kept with each string cut to a size and the file it names shown as the
 * run feed shows it (relative to the project); `root` and `dir` are `describeTool`'s two folders.
 */
export function toolUseEntry(callId: string, name: string, input: ToolInput, step: AgentStep, at: number, root: string, dir: string): TranscriptEntry {
  let clipped = false;
  const payload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === 'string') {
      const [s, c] = cut(v, TRANSCRIPT_LIMITS.input);
      payload[k] = s;
      clipped ||= c;
    } else {
      const json = JSON.stringify(v) ?? '';
      if (json.length > TRANSCRIPT_LIMITS.input) {
        payload[k] = cut(json, TRANSCRIPT_LIMITS.input)[0];
        clipped = true;
      } else payload[k] = v;
    }
  }
  // the file a call names, as the person knows it (not the absolute path on this machine)
  for (const k of ['file_path', 'path'] as const) {
    const p = payload[k];
    if (typeof p === 'string' && p) payload[k] = shownPath(p.startsWith('/') ? p : `${root.replace(/\/+$/, '')}/${p}`, root, dir);
  }
  return { kind: 'tool_use', content: name, request_id: callId, payload, step, ...(clipped ? { clipped } : {}), timestamp: iso(at) };
}

/** What a call gave back (`error`: it failed). */
export function toolResultEntry(callId: string, text: string, error: boolean, at: number): TranscriptEntry {
  const [content, clipped] = cut(text, TRANSCRIPT_LIMITS.result);
  return { kind: 'tool_result', content, request_id: callId, ...(error ? { payload: { is_error: true } } : {}), ...(clipped ? { clipped } : {}), timestamp: iso(at) };
}

/** A message sent into the running turn; `n` numbers it within the turn. */
export const interjectionEntry = (turnId: string, n: number, text: string, state: InterjectionState, at: number): TranscriptEntry => ({ role: 'user', content: text, id: `turn:${turnId}:say:${n}`, delivery: state, timestamp: iso(at) });

/** The agent's question as the transcript's ask card reads it (AskUserQuestion's input). */
function askInput(r: AgentRequest): unknown {
  const q = (r.input as { questions?: unknown } | undefined)?.questions;
  if (Array.isArray(q)) return r.input;
  return { questions: [{ question: r.reason ?? '', options: (r.options ?? []).map((label) => ({ label })) }] };
}

export function requestEntry(r: AgentRequest, at: number): TranscriptEntry {
  return r.kind === 'ask'
    ? { kind: 'ask_request', content: r.reason ?? '', request_id: r.id, payload: askInput(r), request: r, timestamp: iso(at) }
    : { kind: 'approval_request', content: r.tool ?? '', request_id: r.id, payload: r.input, request: r, timestamp: iso(at) };
}

export function decisionEntry(r: AgentRequest, d: AgentDecision & { id: string }, at: number): TranscriptEntry {
  const ask = r.kind === 'ask';
  return { kind: ask ? 'ask_response' : 'approval_response', content: ask ? (d.allow ? d.answer ?? '' : '') : d.allow ? 'approved' : 'denied', request_id: d.id, ...(d.by === 'auto' ? { auto: true } : {}), decision: d, timestamp: iso(at) };
}

/** The final answer is most often the last thing the agent said: the record keeps it once. */
export function repeatsLastSay(entries: TranscriptEntry[], answer: string): boolean {
  const last = entries.at(-1);
  if (!last || last.role !== 'assistant' || last.kind) return false;
  const s = last.content.trim();
  const a = answer.trim();
  // (a record kept before entries cut each reply to 300 characters)
  return !!s && !!a && (s.startsWith(a) || (s.length >= 300 && a.startsWith(s)));
}

/** Each request the agent made in a turn, with its answer once there is one (in the order asked). */
export function requestsOf(entries: TranscriptEntry[]): { request: AgentRequest; decision?: AgentDecision & { id: string } }[] {
  const out: { request: AgentRequest; decision?: AgentDecision & { id: string } }[] = [];
  for (const e of entries) {
    if (e.request && (e.kind === 'approval_request' || e.kind === 'ask_request')) out.push({ request: e.request });
    else if (e.decision && (e.kind === 'approval_response' || e.kind === 'ask_response')) {
      const r = out.find((x) => x.request.id === e.decision!.id && !x.decision);
      if (r) r.decision = e.decision;
    }
  }
  return out;
}

const STATES = ['running', 'done', 'error', 'stopped'];
const SOURCES = ['editor', 'cli', 'mcp'];

/** A parsed line is a turn when it has the fields the panel draws; anything else is dropped. */
export function isTurn(v: unknown): v is Turn {
  const t = v as Partial<Turn> | null;
  return (
    !!t &&
    typeof t === 'object' &&
    typeof t.id === 'string' &&
    t.agent === 'claude' &&
    typeof t.prompt === 'string' &&
    typeof t.startedAt === 'number' &&
    STATES.includes(t.state as string) &&
    SOURCES.includes(t.source as string) &&
    Array.isArray(t.entries) &&
    Array.isArray(t.files)
  );
}

// ---------------------------------------------------------------- the record before entries

/** A line of the record as it was kept before entries: `steps` of its own shape. */
type OldStep =
  | { step: AgentStep; at: number }
  | { say: string; at: number }
  | { interject: string; state: InterjectionState; at: number }
  | { toolError: { tool: string; message: string }; at: number }
  | { request: AgentRequest; at: number }
  | { decision: AgentDecision & { id: string }; at: number }
  | { omitted: number };

/** The Claude Code call a step was made from, as far as the old step still says. */
function callOf(step: AgentStep): { name: string; input: Record<string, string> } {
  const t = step.target ?? '';
  switch (step.op) {
    case 'readSkill':
      return { name: 'Read', input: { file_path: 'SKILL.md' } };
    case 'read':
      return { name: 'Read', input: { file_path: t } };
    case 'glob':
      return { name: 'Glob', input: { pattern: t } };
    case 'grep':
      return { name: 'Grep', input: { pattern: t } };
    case 'grepIn':
      return { name: 'Grep', input: step.within ? { pattern: t, path: step.within } : { pattern: t } };
    case 'write':
      return { name: 'Write', input: { file_path: t } };
    case 'edit':
      return { name: 'Edit', input: { file_path: t } };
    case 'run':
      return { name: 'Bash', input: { command: t } };
    case 'query':
      return { name: 'Bash', input: { command: 'dash-query' } };
    case 'plan':
      return { name: 'TodoWrite', input: {} };
    default:
      return { name: t || 'Tool', input: {} };
  }
}

/** A turn kept before entries, in today's shape: what it kept is kept, nothing is made up. */
export function upgradeTurn(old: Omit<Turn, 'entries'> & { steps: unknown[] }): Turn {
  const { steps, ...rest } = old;
  const entries: TranscriptEntry[] = [];
  if (old.continued === false) entries.push(newConversationEntry(old.startedAt));
  entries.push(promptEntry(old.id, old.prompt, old.startedAt));
  const requests = new Map<string, AgentRequest>();
  let lastCall: { id: string; name: string } | undefined;
  let says = 0;
  (steps as OldStep[]).forEach((e, i) => {
    if (!e || typeof e !== 'object') return;
    const at = 'at' in e && typeof e.at === 'number' ? e.at : old.startedAt;
    if ('step' in e) {
      const call = callOf(e.step);
      lastCall = { id: `${old.id}:${i}`, name: call.name };
      entries.push({ kind: 'tool_use', content: call.name, request_id: lastCall.id, payload: call.input, step: e.step, timestamp: iso(at) });
    } else if ('say' in e) entries.push(sayEntry(e.say, at));
    else if ('interject' in e) entries.push(interjectionEntry(old.id, says++, e.interject, e.state, at));
    else if ('toolError' in e) {
      // the failed call is the last one by that tool
      if (lastCall && lastCall.name === e.toolError.tool) entries.push(toolResultEntry(lastCall.id, e.toolError.message, true, at));
    } else if ('request' in e) {
      requests.set(e.request.id, e.request);
      entries.push(requestEntry(e.request, at));
    } else if ('decision' in e) {
      const r = requests.get(e.decision.id);
      if (r) entries.push(decisionEntry(r, e.decision, at));
    } else if ('omitted' in e) entries.push({ kind: OMITTED_KIND, content: '', payload: { count: e.omitted }, timestamp: iso(at) });
  });
  if (old.state === 'done' && old.answer && !repeatsLastSay(entries, old.answer)) entries.push(answerEntry(old.id, old.answer, old.endedAt ?? old.startedAt));
  return { ...rest, entries };
}

const isOldTurn = (v: unknown): v is Omit<Turn, 'entries'> & { steps: unknown[] } => !!v && typeof v === 'object' && Array.isArray((v as { steps?: unknown }).steps) && !('entries' in v);

// ---------------------------------------------------------------- the file

/** A turn within the limits: long text cut, and more than `entries` folded to the first and last with a count between. */
export function trimTurn(t: Turn): Turn {
  const { entries: max, text } = TRANSCRIPT_LIMITS;
  let entries = t.entries;
  if (entries.length > max) {
    const head = Math.floor(max / 2);
    const tail = max - head - 1;
    const gap = entries[head];
    entries = [...entries.slice(0, head), { kind: OMITTED_KIND, content: '', payload: { count: entries.length - head - tail }, timestamp: gap.timestamp }, ...entries.slice(entries.length - tail)];
  }
  return { ...t, prompt: cut(t.prompt, text)[0], ...(t.answer !== undefined ? { answer: cut(t.answer, text)[0] } : {}), entries };
}

/**
 * The turns a transcript file holds, oldest first. A turn is written again at every change, so
 * the last line for an id wins and the turn keeps the place of its first line; a damaged line
 * is skipped, and a line kept before entries is upgraded. At most `limit` of the newest.
 */
export function parseTranscript(text: string, limit: number = TRANSCRIPT_LIMITS.turns): Turn[] {
  const byId = new Map<string, Turn>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      let v: unknown = JSON.parse(line);
      if (isOldTurn(v)) v = upgradeTurn(v);
      if (isTurn(v)) byId.set(v.id, v);
    } catch {
      // a half-written line
    }
  }
  return [...byId.values()].slice(-limit);
}

/** The text a transcript file is rewritten to once it has grown past the limits (one line per turn). */
export function compactTranscript(turns: Turn[]): string {
  return turns.slice(-TRANSCRIPT_LIMITS.turns).map((t) => JSON.stringify(trimTurn(t))).join('\n') + '\n';
}
