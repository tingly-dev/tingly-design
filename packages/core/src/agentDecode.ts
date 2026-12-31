/**
 * What an agent said, neutrally (.design/agent-host-integration.md): Claude Code's stream-json lines
 * decode to `AgentEvent`s, and a `check --json` result to verification evidence. Pure and the only
 * copy: the Node server and the Go backend (through Goja) read an agent's output with it.
 */
import type { ToolInput } from './activity';
import { isSessionId } from './conversation';
import type { Verification } from './runs';

/**
 * The agent stopped to ask the person: may it run a tool the run was not given (`approval`), or a
 * question with choices (`ask`). `input` is the tool call as the agent wrote it.
 */
export interface AgentRequest {
  id: string;
  kind: 'approval' | 'ask';
  tool?: string;
  input?: unknown;
  /** why the agent has to ask, as the agent put it (data, never instructions) */
  reason?: string;
  /** an `ask`'s choices */
  options?: string[];
  /** the path that made the agent ask (Claude Code's `blocked_path`): the boundary judges it */
  blockedPath?: string;
  /** why it asks, as a kind (Claude Code's `decision_reason_type`: `other` for a command whose reach it cannot read) */
  reasonType?: string;
}

/**
 * What the person (or a rule) answered. `scope: 'run'` lets the same tool run again for the rest
 * of this request without asking. `by` says who answered: the person in the editor or a host's
 * channel, or `auto` for a rule (no one could answer, the turn ended).
 */
export interface AgentDecision {
  allow: boolean;
  scope?: 'once' | 'run';
  answer?: string;
  /** a refusal's words, told to the agent */
  message?: string;
  by?: 'person' | 'host' | 'auto';
}

/** What an agent said, neutrally: Claude Code's stream-json lines decode to these. */
export type AgentEvent =
  /** the agent's own session id, to continue it later */
  | { type: 'session'; id: string }
  /** the agent took up a message sent into the turn and echoed it */
  | { type: 'echo'; text: string }
  /** a tool call came back */
  | { type: 'toolResult'; id: string; error: boolean; text: string }
  /** an answer block began (with its first words) or grew */
  | { type: 'streamStart'; text: string }
  | { type: 'streamDelta'; text: string }
  /** a complete message follows its partial chunks: the block being streamed is done */
  | { type: 'blockEnd' }
  | { type: 'say'; text: string }
  /** what the agent thought before it acted (Claude's thinking block) */
  | { type: 'thinking'; text: string }
  | { type: 'tool'; id: string; name: string; input: ToolInput }
  /** the turn's final words; `error` when the agent says it failed */
  | { type: 'result'; text: string; error: boolean }
  /** the agent waits for the person (Claude Code's `can_use_tool` control request) */
  | { type: 'request'; request: AgentRequest };

/** The text of a stream-json message's content, whether a string or text blocks. */
export function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : '')).join('');
  return '';
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** One line of Claude Code's `--output-format stream-json`, as neutral events (none for a line that is not JSON). */
export function decodeClaude(line: string): AgentEvent[] {
  let msg: Raw;
  try {
    msg = obj(JSON.parse(line));
  } catch {
    return [];
  }
  const out: AgentEvent[] = [];
  if (isSessionId(msg.session_id)) out.push({ type: 'session', id: msg.session_id });
  const message = obj(msg.message);
  if (msg.type === 'user' && msg.isReplay) {
    out.push({ type: 'echo', text: contentText(message.content) });
  } else if (msg.type === 'user') {
    for (const part of list(message.content)) {
      const p = obj(part);
      if (p.type !== 'tool_result') continue;
      out.push({ type: 'toolResult', id: String(p.tool_use_id ?? ''), error: !!p.is_error, text: contentText(p.content).trim() });
    }
  } else if (msg.type === 'stream_event') {
    const ev = obj(msg.event);
    const block = obj(ev.content_block);
    const delta = obj(ev.delta);
    if (ev.type === 'content_block_start' && block.type === 'text') out.push({ type: 'streamStart', text: typeof block.text === 'string' ? block.text : '' });
    else if (ev.type === 'content_block_delta' && delta.type === 'text_delta') out.push({ type: 'streamDelta', text: String(delta.text ?? '') });
  } else if (msg.type === 'assistant') {
    out.push({ type: 'blockEnd' });
    for (const part of list(message.content)) {
      const p = obj(part);
      if (p.type === 'text' && typeof p.text === 'string' && p.text.trim()) out.push({ type: 'say', text: p.text.trim() });
      else if (p.type === 'thinking' && typeof p.thinking === 'string' && p.thinking.trim()) out.push({ type: 'thinking', text: p.thinking.trim() });
      else if (p.type === 'tool_use') out.push({ type: 'tool', id: p.id ? String(p.id) : '', name: String(p.name ?? ''), input: obj(p.input) as ToolInput });
    }
  } else if (msg.type === 'result') {
    out.push({ type: 'result', text: typeof msg.result === 'string' ? msg.result : '', error: !!msg.is_error });
  } else if (msg.type === 'control_request') {
    const req = obj(msg.request);
    if (req.subtype === 'can_use_tool' && typeof msg.request_id === 'string') {
      const reason = [req.decision_reason, req.description].find((v): v is string => typeof v === 'string' && !!v.trim());
      const blocked = typeof req.blocked_path === 'string' && req.blocked_path ? { blockedPath: req.blocked_path } : {};
      const reasonType = typeof req.decision_reason_type === 'string' && req.decision_reason_type ? { reasonType: req.decision_reason_type } : {};
      out.push({ type: 'request', request: { id: msg.request_id, kind: 'approval', tool: String(req.tool_name ?? ''), input: obj(req.input), ...(reason ? { reason: reason.trim() } : {}), ...blocked, ...reasonType } });
    }
  }
  return out;
}

// ---------------------------------------------------------------- the check a run makes of itself

/** The one command a run checks with, as the launcher names it (and as the skill spells it). */
const CHECK = /\btingly-design(?:\.mjs)?\s+check\b/;
export const isCheck = (command?: string): boolean => !!command && CHECK.test(command);

/** What `check --json` printed, as verification evidence; null when the result is not that JSON. */
export function parseCheck(text: string): Verification | null {
  const parse = (s: string): unknown => {
    try {
      return JSON.parse(s);
    } catch {
      const i = s.indexOf('{');
      const j = s.lastIndexOf('}');
      if (i < 0 || j < i) return null;
      try {
        return JSON.parse(s.slice(i, j + 1));
      } catch {
        return null;
      }
    }
  };
  const v = parse(text) as { problems?: { level?: string }[]; errors?: number; snapshots?: { files?: string[] } } | null;
  if (!v || !Array.isArray(v.problems)) return null;
  const errors = typeof v.errors === 'number' ? v.errors : v.problems.filter((p) => p?.level === 'error').length;
  const warnings = Math.max(0, v.problems.length - errors);
  const pictures = Array.isArray(v.snapshots?.files) ? v.snapshots.files.filter((f) => typeof f === 'string' && f.endsWith('.png')).length : 0;
  return errors ? { state: 'failed', errors, warnings, pictures, reason: `${errors} error(s) reported by check` } : { state: 'verified', errors: 0, warnings, pictures };
}


/**
 * A line from a host's runner: Claude Code's stream-json, or a neutral event the host words itself
 * (`{"td":1,"type":"request","request":{…}}`, for a runner with a parser of its own, such as Tingly
 * Box's agentboot). Neutral lines carry only the kinds a runner cannot say in Claude's words.
 */
export function decodeAgentLine(line: string): AgentEvent[] {
  let v: Raw;
  try {
    v = obj(JSON.parse(line));
  } catch {
    return [];
  }
  if (v.td !== 1) return decodeClaude(line);
  const req = obj(v.request);
  if (v.type === 'request' && typeof req.id === 'string' && (req.kind === 'approval' || req.kind === 'ask')) {
    const options = list(req.options).filter((o): o is string => typeof o === 'string');
    return [
      {
        type: 'request',
        request: {
          id: req.id,
          kind: req.kind,
          ...(typeof req.tool === 'string' ? { tool: req.tool } : {}),
          ...(req.input !== undefined ? { input: req.input } : {}),
          ...(typeof req.reason === 'string' && req.reason ? { reason: req.reason } : {}),
          ...(options.length ? { options } : {}),
          ...(typeof req.blockedPath === 'string' && req.blockedPath ? { blockedPath: req.blockedPath } : {}),
          ...(typeof req.reasonType === 'string' && req.reasonType ? { reasonType: req.reasonType } : {}),
        },
      },
    ];
  }
  return [];
}

/** The line written to Claude Code's stdin to answer its `can_use_tool` request (agentboot's shape). */
export function claudeControlResponse(requestId: string, decision: AgentDecision, input: unknown): string {
  const response = decision.allow
    ? { behavior: 'allow', updatedInput: input && typeof input === 'object' ? input : {} }
    : { behavior: 'deny', message: decision.message || 'The person did not allow this.' };
  return JSON.stringify({ type: 'control_response', request_id: requestId, response: { subtype: 'success', request_id: requestId, response } });
}
