import { describe, expect, it } from 'vitest';
import { claudeControlResponse, contentText, decodeAgentLine, decodeClaude, isCheck, parseCheck } from '../src/agentDecode';

const S = '0f4c2b8e-1d2a-4c3b-9e8f-7a6b5c4d3e2f';
const line = (o: unknown) => JSON.stringify(o);

describe('decodeClaude', () => {
  it('ignores what is not JSON', () => {
    expect(decodeClaude('not json')).toEqual([]);
    expect(decodeClaude('')).toEqual([]);
  });
  it('reports the session id first, on any message that carries one', () => {
    expect(decodeClaude(line({ type: 'system', subtype: 'init', session_id: S }))).toEqual([{ type: 'session', id: S }]);
    expect(decodeClaude(line({ type: 'system', session_id: 'not-a-uuid' }))).toEqual([]);
  });
  it('reads an echoed message, as a string or text blocks', () => {
    expect(decodeClaude(line({ type: 'user', isReplay: true, message: { content: 'hello' } }))).toEqual([{ type: 'echo', text: 'hello' }]);
    expect(decodeClaude(line({ type: 'user', isReplay: true, message: { content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] } }))).toEqual([{ type: 'echo', text: 'ab' }]);
  });
  it('reads tool results, trimmed, with their error flag', () => {
    const msg = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: '  denied \n' }, { type: 'text', text: 'x' }, { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'ok' }] }] } };
    expect(decodeClaude(line(msg))).toEqual([
      { type: 'toolResult', id: 't1', error: true, text: 'denied' },
      { type: 'toolResult', id: 't2', error: false, text: 'ok' },
    ]);
    expect(decodeClaude(line({ type: 'user', message: { content: 'plain' } }))).toEqual([]);
  });
  it('reads streamed answer chunks', () => {
    expect(decodeClaude(line({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text', text: 'He' } } }))).toEqual([{ type: 'streamStart', text: 'He' }]);
    expect(decodeClaude(line({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text' } } }))).toEqual([{ type: 'streamStart', text: '' }]);
    expect(decodeClaude(line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'llo' } } }))).toEqual([{ type: 'streamDelta', text: 'llo' }]);
    expect(decodeClaude(line({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use' } } }))).toEqual([]);
  });
  it('ends the streamed block at the complete message, then says and calls tools in order', () => {
    const msg = { type: 'assistant', session_id: S, message: { content: [{ type: 'text', text: '  Done it.  ' }, { type: 'text', text: '   ' }, { type: 'tool_use', id: 'u1', name: 'Edit', input: { file_path: '/p/a.html' } }, { type: 'tool_use', name: 'Bash' }] } };
    expect(decodeClaude(line(msg))).toEqual([
      { type: 'session', id: S },
      { type: 'blockEnd' },
      { type: 'say', text: 'Done it.' },
      { type: 'tool', id: 'u1', name: 'Edit', input: { file_path: '/p/a.html' } },
      { type: 'tool', id: '', name: 'Bash', input: {} },
    ]);
  });
  it('reads what the agent thought', () => {
    const msg = { type: 'assistant', message: { content: [{ type: 'thinking', thinking: ' The title first. ', signature: 'x' }, { type: 'thinking', thinking: '' }] } };
    expect(decodeClaude(line(msg))).toEqual([{ type: 'blockEnd' }, { type: 'thinking', text: 'The title first.' }]);
  });
  it('reads the final result and whether it failed', () => {
    expect(decodeClaude(line({ type: 'result', result: 'All set.' }))).toEqual([{ type: 'result', text: 'All set.', error: false }]);
    expect(decodeClaude(line({ type: 'result', is_error: true }))).toEqual([{ type: 'result', text: '', error: true }]);
  });
});

describe('contentText', () => {
  it('joins text blocks and ignores the rest', () => {
    expect(contentText([{ text: 'a' }, { type: 'image' }, null, { text: 'b' }])).toBe('ab');
    expect(contentText(42)).toBe('');
  });
});

describe('check evidence', () => {
  it('knows the check command however the launcher is named', () => {
    expect(isCheck('node tingly-design.mjs check "p" --json')).toBe(true);
    expect(isCheck('tingly-design check p')).toBe(true);
    expect(isCheck('node tingly-design.mjs export p')).toBe(false);
    expect(isCheck(undefined)).toBe(false);
  });
  it('reads check --json, even with words around it', () => {
    expect(parseCheck('{"problems":[{"level":"error"},{"level":"warning"}],"snapshots":{"files":["a.png","b.txt"]}}')).toEqual({ state: 'failed', errors: 1, warnings: 1, pictures: 1, reason: '1 error(s) reported by check' });
    expect(parseCheck('Checking…\n{"problems":[],"errors":0}\n')).toEqual({ state: 'verified', errors: 0, warnings: 0, pictures: 0 });
    expect(parseCheck('no json')).toBeNull();
    expect(parseCheck('{"ok":true}')).toBeNull();
  });
});

describe('requests', () => {
  it('reads Claude Code asking to use a tool', () => {
    const line = JSON.stringify({ type: 'control_request', request_id: 'q1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'touch x' }, description: 'make a file', tool_use_id: 'tu' } });
    expect(decodeClaude(line)).toEqual([{ type: 'request', request: { id: 'q1', kind: 'approval', tool: 'Bash', input: { command: 'touch x' }, reason: 'make a file' } }]);
    expect(decodeClaude(JSON.stringify({ type: 'control_request', request_id: 'q2', request: { subtype: 'interrupt' } }))).toEqual([]);
  });
  it('keeps the path that made it ask and the kind of reason, for the boundary', () => {
    const line = JSON.stringify({ type: 'control_request', request_id: 'q3', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'cat /etc/x' }, blocked_path: '/etc/x', decision_reason_type: 'other' } });
    expect(decodeClaude(line)).toEqual([{ type: 'request', request: { id: 'q3', kind: 'approval', tool: 'Bash', input: { command: 'cat /etc/x' }, blockedPath: '/etc/x', reasonType: 'other' } }]);
    expect(decodeAgentLine(JSON.stringify({ td: 1, type: 'request', request: { id: 'r', kind: 'approval', tool: 'Bash', blockedPath: '/etc/x', reasonType: 'other' } }))).toEqual([{ type: 'request', request: { id: 'r', kind: 'approval', tool: 'Bash', blockedPath: '/etc/x', reasonType: 'other' } }]);
  });
  it('reads a runner\'s neutral request line, and Claude lines through it', () => {
    expect(decodeAgentLine(JSON.stringify({ td: 1, type: 'request', request: { id: 'r', kind: 'ask', reason: 'which?', options: ['a', 2, 'b'] } }))).toEqual([{ type: 'request', request: { id: 'r', kind: 'ask', reason: 'which?', options: ['a', 'b'] } }]);
    expect(decodeAgentLine(JSON.stringify({ td: 1, type: 'request', request: { kind: 'approval' } }))).toEqual([]);
    expect(decodeAgentLine(JSON.stringify({ type: 'result', result: 'ok' }))).toEqual([{ type: 'result', text: 'ok', error: false }]);
    expect(decodeAgentLine('nope')).toEqual([]);
  });
  it('answers Claude Code as agentboot does', () => {
    expect(JSON.parse(claudeControlResponse('q1', { allow: true }, { command: 'ls' }))).toEqual({ type: 'control_response', request_id: 'q1', response: { subtype: 'success', request_id: 'q1', response: { behavior: 'allow', updatedInput: { command: 'ls' } } } });
    expect(JSON.parse(claudeControlResponse('q1', { allow: false, message: 'no' }, {})).response.response).toEqual({ behavior: 'deny', message: 'no' });
  });
});
