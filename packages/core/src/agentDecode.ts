/**
 * What an agent said, neutrally (.design/agent-host-integration.md): Claude Code's stream-json lines
 * decode to `AgentEvent`s, and a `check --json` result to verification evidence. Pure and the only
 * copy: the Node server and the Go backend (through Goja) read an agent's output with it.
 */
import type { ToolInput } from './activity';
import { isSessionId } from './conversation';
import type { Verification } from './runs';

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
  | { type: 'tool'; id: string; name: string; input: ToolInput }
  /** the turn's final words; `error` when the agent says it failed */
  | { type: 'result'; text: string; error: boolean };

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
      else if (p.type === 'tool_use') out.push({ type: 'tool', id: p.id ? String(p.id) : '', name: String(p.name ?? ''), input: obj(p.input) as ToolInput });
    }
  } else if (msg.type === 'result') {
    out.push({ type: 'result', text: typeof msg.result === 'string' ? msg.result : '', error: !!msg.is_error });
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

