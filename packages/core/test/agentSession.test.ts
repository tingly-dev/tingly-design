import { describe, expect, it } from 'vitest';
import { AgentSession, type AgentSessionConfig, type AgentSessionEffect, type AgentSessionInput } from '../src/agentSession';

const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const kindOf = (e: { kind?: string; role?: string }) => e.kind ?? e.role;
const cfg = (over: Partial<AgentSessionConfig> = {}): AgentSessionConfig => ({ id: 'r1', prompt: 'Make it blue', source: 'editor', startedAt: 1000, root: '/root', dir: '/p/deck', driver: 'stdin', ...over });
const j = (o: unknown) => JSON.stringify(o);
const init = j({ type: 'system', subtype: 'init', session_id: S1 });
const result = (text = 'Blue now.', error = false) => j({ type: 'result', result: text, is_error: error });
const tool = (id: string, name: string, input: unknown) => j({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });

/** An input without its time: the helper gives each the next tick. */
type In = AgentSessionInput extends infer T ? (T extends unknown ? Omit<T, 'now'> & { now?: number } : never) : never;

/** A session driven through inputs, keeping every effect it asked for. */
function drive(c: AgentSessionConfig) {
  const s = new AgentSession(c);
  const all: AgentSessionEffect[] = [];
  let now = c.startedAt;
  const step = (input: In) => {
    now = input.now ?? now + 10;
    const out = s.step({ ...input, now } as AgentSessionInput);
    all.push(...out);
    return out;
  };
  const of = <T extends AgentSessionEffect['type']>(t: T) => all.filter((e): e is Extract<AgentSessionEffect, { type: T }> => e.type === t);
  const events = () => of('publish').map((e) => e.event);
  return { s, step, all, of, events };
}

describe('AgentSession', () => {
  it('starts: publishes, records, launches the stream attempt', () => {
    const d = drive(cfg({ resume: S1 }));
    const out = d.step({ type: 'start', now: 1000 });
    expect(out.map((e) => e.type)).toEqual(['publish', 'publish', 'record', 'log', 'launch']);
    expect(d.events()[0]).toEqual({ type: 'delegate', id: 'r1', state: 'start', text: 'Make it blue', at: 1000, source: 'editor', continued: true });
    expect(d.events()[1].entry).toEqual({ role: 'user', content: 'Make it blue', id: 'turn:r1', timestamp: new Date(1000).toISOString() });
    expect(out[4]).toEqual({ type: 'launch', resume: S1, mode: 'stream' });
    expect(d.s.turn).toMatchObject({ id: 'r1', agent: 'claude', state: 'running', continued: true, entries: [{ role: 'user', id: 'turn:r1' }], files: [] });
    // a turn that begins a new conversation opens with the divider
    expect(drive(cfg()).s.turn.entries.map(kindOf)).toEqual(['command', 'user']);
  });

  it('runs a turn: session kept at once, steps, the answer, then done with the conversation kept', () => {
    const d = drive(cfg());
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    d.step({ type: 'line', line: init });
    expect(d.of('keep')[0].conversation).toMatchObject({ session: S1, prompt: 'Make it blue' });
    d.step({ type: 'line', line: tool('t1', 'Edit', { file_path: '/p/deck/slides/a.html' }) });
    d.step({ type: 'line', line: j({ type: 'assistant', message: { content: [{ type: 'text', text: ' Done. ' }] } }) });
    const r = d.step({ type: 'line', line: result() });
    // nothing pending: the input closes a moment after the result
    expect(r).toEqual([{ type: 'timer', name: 'close', ms: 400 }]);
    expect(d.step({ type: 'timer', name: 'close' })).toEqual([{ type: 'endInput' }]);
    d.step({ type: 'exit', ok: true, stderr: '', code: 0, runs: null });
    expect(d.s.turn.state).toBe('done');
    expect(d.s.turn.answer).toBe('Blue now.');
    expect(d.s.turn.files).toEqual(['slides/a.html']);
    // the reply, then the answer (which says more)
    expect(d.s.turn.entries.map(kindOf)).toEqual(['command', 'user', 'tool_use', 'assistant', 'assistant']);
    expect(d.s.turn.entries.slice(3).map((e) => e.content)).toEqual(['Done.', 'Blue now.']);
    // the editor hears the answer as a row too, before the end
    expect(d.events().at(-2)?.entry).toMatchObject({ role: 'assistant', content: 'Blue now.', id: 'turn:r1:answer' });
    expect(d.s.turn.entries[2]).toMatchObject({ content: 'Edit', request_id: 't1', payload: { file_path: 'slides/a.html' }, step: { op: 'edit', changed: 'slides/a.html' } });
    expect(d.s.turn.verification).toEqual({ state: 'unverified' });
    const last = d.events().at(-1)!;
    expect(last).toMatchObject({ state: 'done', text: 'Blue now.', stream: '' });
    expect(d.of('keep')).toHaveLength(2);
    expect(d.all.at(-1)).toEqual({ type: 'ended' });
    // a finished session takes nothing more
    expect(d.step({ type: 'line', line: result() })).toEqual([]);
  });

  it('coalesces streamed answer chunks into one event per timer and clears them at the complete message', () => {
    const d = drive(cfg());
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    d.step({ type: 'line', line: j({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text', text: 'He' } } }) });
    expect(d.step({ type: 'line', line: j({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'l' } } }) })).toEqual([{ type: 'timer', name: 'stream', ms: 90 }]);
    expect(d.step({ type: 'line', line: j({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } } }) })).toEqual([]);
    expect(d.step({ type: 'timer', name: 'stream' })).toMatchObject([{ type: 'publish', event: { stream: 'Hello' } }]);
    const end = d.step({ type: 'line', line: j({ type: 'assistant', message: { content: [] } }) });
    expect(end).toMatchObject([{ type: 'publish', event: { stream: '' } }]);
  });

  it('sends a message into the turn, marks it read on the echo, and keeps the input open for it', () => {
    const d = drive(cfg());
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    const ref = d.s.interjectionCount;
    const out = d.step({ type: 'interject', text: 'also bold', live: true });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: 'send', ref });
    expect((out[0] as { text: string }).text).toMatch(/also bold$/);
    d.step({ type: 'delivery', ref, ok: true });
    expect(d.s.interjectionState(ref)).toBe('sent');
    // a result while a message is pending waits for its echo instead of closing
    expect(d.step({ type: 'line', line: result('first') })).toEqual([{ type: 'timer', name: 'echo', ms: 3000 }]);
    d.step({ type: 'line', line: j({ type: 'user', isReplay: true, message: { content: 'also bold' } }) });
    expect(d.s.interjectionState(ref)).toBe('read');
    expect(d.events().filter((e) => e.entry?.delivery).map((e) => e.entry!.delivery)).toEqual(['sent', 'read']);
    expect(new Set(d.events().filter((e) => e.entry?.delivery).map((e) => e.entry!.id)).size).toBe(1);
  });

  it('a message the stdin process cannot take fails; one a runner cannot take waits for the next turn', () => {
    const a = drive(cfg());
    a.step({ type: 'start' });
    a.step({ type: 'launched' });
    const r = a.s.interjectionCount;
    a.step({ type: 'interject', text: 'x', live: true });
    a.step({ type: 'delivery', ref: r, ok: false });
    expect(a.s.interjectionState(r)).toBeNull();
    expect(a.s.turn.entries.slice(2)).toMatchObject([{ role: 'user', content: 'x', delivery: 'failed' }]);

    const b = drive(cfg({ driver: 'runner' }));
    b.step({ type: 'start' });
    b.step({ type: 'launched' });
    b.step({ type: 'interject', text: 'y', live: true });
    b.step({ type: 'delivery', ref: 0, ok: false });
    expect(b.s.interjectionState(0)).toBe('queued');
  });

  it('queues a message while nothing runs, writes it into the next attempt, and runs leftovers as the next turn', () => {
    const d = drive(cfg({ driver: 'runner' }));
    d.step({ type: 'start' });
    d.step({ type: 'interject', text: 'later', live: false });
    expect(d.s.interjectionState(0)).toBe('queued');
    const l = d.step({ type: 'launched' });
    expect(l).toMatchObject([{ type: 'send', ref: 0 }]);
    d.step({ type: 'delivery', ref: 0, ok: false });
    expect(d.s.interjectionState(0)).toBe('queued');
    d.step({ type: 'line', line: init });
    d.step({ type: 'line', line: result() });
    d.step({ type: 'exit', ok: true, stderr: '', runs: null });
    expect(d.s.interjectionState(0)).toBe('read');
    expect(d.of('next')).toEqual([{ type: 'next', prompt: 'later', source: 'editor', resume: S1 }]);
  });

  it('a runner reads a held message at the result, with no echo wait and no input to close', () => {
    const d = drive(cfg({ driver: 'runner' }));
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    d.step({ type: 'interject', text: 'z', live: true });
    d.step({ type: 'delivery', ref: 0, ok: true });
    const r = d.step({ type: 'line', line: result() });
    expect(r.filter((e) => e.type === 'timer')).toEqual([]);
    expect(d.s.interjectionState(0)).toBe('read');
  });

  it('retries a conversation Claude Code no longer has once as a new one', () => {
    const d = drive(cfg({ resume: S1 }));
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    const out = d.step({ type: 'exit', ok: false, stderr: 'No conversation found with session ID: x', code: 1, runs: null });
    expect(out.map((e) => e.type)).toEqual(['log', 'forget', 'record', 'publish', 'launch']);
    expect(out[4]).toEqual({ type: 'launch', mode: 'stream' });
    expect(d.s.turn.continued).toBe(false);
    // the record opens with the divider after all
    expect(d.events().at(-1)).toMatchObject({ continued: false, prepend: true, entry: { kind: 'command', content: 'clear' } });
    expect(d.s.turn.entries.map(kindOf)).toEqual(['command', 'user']);
    d.step({ type: 'launched' });
    d.step({ type: 'line', line: j({ type: 'system', session_id: S2 }) });
    d.step({ type: 'exit', ok: true, stderr: '', code: 0, runs: null });
    expect(d.s.turn.state).toBe('done');
    expect(d.of('keep').at(-1)!.conversation.session).toBe(S2);
  });

  it('falls back to a one-shot run when claude takes no stream input, and queues messages there', () => {
    const d = drive(cfg());
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    const out = d.step({ type: 'exit', ok: false, stderr: 'error: unknown option --input-format', code: 1, runs: null });
    expect(out.at(-1)).toEqual({ type: 'launch', mode: 'oneshot' });
    d.step({ type: 'launched' });
    expect(d.step({ type: 'interject', text: 'q', live: true }).some((e) => e.type === 'send')).toBe(false);
    expect(d.s.interjectionState(0)).toBe('queued');
    // a runner never falls back
    const r = drive(cfg({ driver: 'runner' }));
    r.step({ type: 'start' });
    r.step({ type: 'launched' });
    r.step({ type: 'exit', ok: false, stderr: 'stream-json broke', runs: null });
    expect(r.s.turn.state).toBe('error');
  });

  it('stops: halts the attempt, ends stopped with no answer, unverified', () => {
    const d = drive(cfg());
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    expect(d.step({ type: 'stop' })).toEqual([{ type: 'halt' }]);
    d.step({ type: 'exit', ok: false, stderr: '', code: null, runs: null });
    expect(d.s.turn.state).toBe('stopped');
    expect(d.s.turn.answer).toBeUndefined();
    expect(d.s.turn.verification).toEqual({ state: 'unverified', reason: 'stopped' });
    expect(d.events().at(-1)).not.toHaveProperty('text');
    // stopped before the attempt was running: it is halted as soon as it is
    const e = drive(cfg({ driver: 'runner' }));
    e.step({ type: 'start' });
    expect(e.step({ type: 'stop' })).toEqual([]);
    expect(e.step({ type: 'launched' })).toEqual([{ type: 'halt' }]);
  });

  it('keeps what the agent thought and what each call gave back', () => {
    const d = drive(cfg());
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    d.step({ type: 'line', line: j({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Read it first.' }] } }) });
    d.step({ type: 'line', line: tool('t1', 'Read', { file_path: '/p/deck/a.html' }) });
    d.step({ type: 'line', line: j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '<p>hi</p>' }] } }) });
    expect(d.s.turn.entries.slice(2)).toMatchObject([{ kind: 'thinking', content: 'Read it first.' }, { kind: 'tool_use', request_id: 't1', payload: { file_path: 'a.html' } }, { kind: 'tool_result', request_id: 't1', content: '<p>hi</p>' }]);
    expect(d.events().filter((e) => e.entry).map((e) => e.entry!.kind ?? e.entry!.role)).toEqual(['command', 'user', 'thinking', 'tool_use', 'tool_result']);
  });

  it('fails with why: stderr and the error result, cut to 800, and a tool error line', () => {
    const d = drive(cfg());
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    d.step({ type: 'line', line: tool('t9', 'Write', { file_path: '/elsewhere/x' }) });
    d.step({ type: 'line', line: j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't9', is_error: true, content: 'Permission denied' }] } }) });
    d.step({ type: 'line', line: result('boom', true) });
    d.step({ type: 'exit', ok: false, stderr: 'warn: ', code: 2, runs: null });
    expect(d.s.turn.state).toBe('error');
    expect(d.s.turn.answer).toBe('warn: boom');
    expect(d.s.turn.entries[3]).toMatchObject({ kind: 'tool_result', request_id: 't9', content: 'Permission denied', payload: { is_error: true } });
    const r = drive(cfg({ driver: 'runner' }));
    r.step({ type: 'start' });
    r.step({ type: 'launched' });
    r.step({ type: 'line', line: result('bad', true) });
    r.step({ type: 'exit', ok: false, stderr: 'exit 1', runs: null });
    expect(r.s.turn.answer).toBe('bad');
    const n = drive(cfg());
    n.step({ type: 'start' });
    n.step({ type: 'launched' });
    n.step({ type: 'exit', ok: false, stderr: '', code: 3, runs: null });
    expect(n.s.turn.answer).toBe('claude exited with 3');
  });

  it('verifies from a fresh .runs.json, else a check the run made, else nothing', () => {
    const fresh = drive(cfg());
    fresh.step({ type: 'start' });
    fresh.step({ type: 'launched' });
    fresh.step({ type: 'exit', ok: true, stderr: '', code: 0, runs: { at: new Date(5000).toISOString(), problems: [{ level: 'error' }] } });
    expect(fresh.s.turn.verification).toMatchObject({ state: 'failed', errors: 1, reason: '1 error(s) in the report' });
    const check = drive(cfg({ startedAt: 4000 }));
    check.step({ type: 'start' });
    check.step({ type: 'launched' });
    check.step({ type: 'line', line: tool('c1', 'Bash', { command: 'node tingly-design.mjs check "p" --json' }) });
    check.step({ type: 'line', line: j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: '{"problems":[]}' }] } }) });
    check.step({ type: 'exit', ok: true, stderr: '', code: 0, runs: { at: new Date(0).toISOString(), problems: [] }, now: 5000 });
    expect(check.s.turn.verification).toEqual({ state: 'verified', errors: 0, warnings: 0, pictures: 0 });
  });

  it('a launch that never started ends at once', () => {
    const d = drive(cfg({ resume: S1 }));
    d.step({ type: 'start' });
    d.step({ type: 'exit', ok: false, stderr: 'spawn ENOENT', runs: null, fatal: true });
    expect(d.s.turn.state).toBe('error');
    expect(d.s.turn.answer).toBe('spawn ENOENT');
    expect(d.of('launch')).toHaveLength(1);
  });
});

describe('AgentSession requests', () => {
  const ask = (id: string, tool = 'AskUserQuestion') => j({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: tool, input: { command: 'ls' } } });
  it('asks the person, answers the agent with the tool call, and lets "for this run" answer the next one', () => {
    const d = drive(cfg({ approvals: 'ask' }));
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    const out = d.step({ type: 'line', line: ask('q1') });
    expect(out).toMatchObject([{ type: 'record' }, { type: 'publish', event: { entry: { kind: 'approval_request', content: 'AskUserQuestion', request_id: 'q1', request: { id: 'q1', kind: 'approval', tool: 'AskUserQuestion' } } } }, { type: 'timer', name: 'approval' }]);
    expect(d.s.isPending('q1')).toBe(true);
    const r = d.step({ type: 'respond', requestId: 'q1', decision: { allow: true, scope: 'run' } });
    expect(r).toContainEqual({ type: 'respond', requestId: 'q1', decision: { allow: true, scope: 'run', by: 'person' }, input: { command: 'ls' } });
    expect(r).toContainEqual({ type: 'cancel', name: 'approval' });
    expect(d.s.isPending('q1')).toBe(false);
    // the same tool again: allowed without asking
    const again = d.step({ type: 'line', line: ask('q2') });
    expect(again).toContainEqual({ type: 'respond', requestId: 'q2', decision: { allow: true, scope: 'run', by: 'auto' }, input: { command: 'ls' } });
    expect(d.s.turn.entries.slice(2).map(kindOf)).toEqual(['approval_request', 'approval_response', 'approval_request', 'approval_response']);
    expect(d.s.turn.entries.at(-1)).toMatchObject({ content: 'approved', auto: true, decision: { id: 'q2', allow: true, by: 'auto' } });
    // an answer to what no longer waits does nothing
    expect(d.step({ type: 'respond', requestId: 'q1', decision: { allow: false } })).toEqual([]);
  });
  it('refuses at once when no one can answer (a request from the command line)', () => {
    const d = drive(cfg({ source: 'cli' }));
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    const out = d.step({ type: 'line', line: ask('q1') });
    expect(out).toContainEqual({ type: 'respond', requestId: 'q1', decision: { allow: false, message: 'Not allowed in this run.', by: 'auto' }, input: { command: 'ls' } });
    expect(d.s.isPending('q1')).toBe(false);
  });
  it('refuses what waits when no one answers in time, when stopped, and records it when the run ends', () => {
    const late = drive(cfg({ approvals: 'ask', driver: 'runner' }));
    late.step({ type: 'start' });
    late.step({ type: 'launched' });
    late.step({ type: 'line', line: j({ td: 1, type: 'request', request: { id: 'r1', kind: 'approval', tool: 'AskUserQuestion' } }) });
    expect(late.step({ type: 'timer', name: 'approval' })).toContainEqual({ type: 'respond', requestId: 'r1', decision: { allow: false, message: 'No one answered in time.', by: 'auto' } });
    const stop = drive(cfg({ approvals: 'ask' }));
    stop.step({ type: 'start' });
    stop.step({ type: 'launched' });
    stop.step({ type: 'line', line: ask('q1') });
    const s = stop.step({ type: 'stop' });
    expect(s.map((e) => e.type)).toEqual(['record', 'publish', 'respond', 'cancel', 'halt']);
    const gone = drive(cfg({ approvals: 'ask' }));
    gone.step({ type: 'start' });
    gone.step({ type: 'launched' });
    gone.step({ type: 'line', line: ask('q1') });
    const end = gone.step({ type: 'exit', ok: false, stderr: 'killed', code: 1, runs: null });
    expect(end.some((e) => e.type === 'respond')).toBe(false);
    expect(gone.s.turn.entries.at(-1)).toMatchObject({ kind: 'approval_response', content: 'denied', decision: { id: 'q1', allow: false, by: 'auto' } });
  });
});

describe('AgentSession file boundary (.design/agent-scope.md)', () => {
  const scope = { read: ['/skills'], write: ['/p/deck'], deny: ['/p/deck/ref'] };
  const want = (id: string, tool: string, input: unknown) => j({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: tool, input } });
  const started = (over: Partial<AgentSessionConfig> = {}) => {
    const d = drive(cfg({ approvals: 'ask', scope, ...over }));
    d.step({ type: 'start' });
    d.step({ type: 'launched' });
    return d;
  };
  const refused = (out: AgentSessionEffect[], id: string) => out.find((e) => e.type === 'respond' && e.requestId === id) as Extract<AgentSessionEffect, { type: 'respond' }> | undefined;
  it('asks the person about a file inside the project', () => {
    const d = started();
    const out = d.step({ type: 'line', line: want('w1', 'Write', { file_path: '/p/deck/slides/a.html', content: 'x' }) });
    expect(out).toContainEqual(expect.objectContaining({ type: 'publish' }));
    expect(d.s.isPending('w1')).toBe(true);
  });
  it('refuses a file outside the project before anyone is asked, even after "allow for this request"', () => {
    const d = started();
    d.step({ type: 'line', line: want('w1', 'Edit', { file_path: '/p/deck/a.html' }) });
    d.step({ type: 'respond', requestId: 'w1', decision: { allow: true, scope: 'run' } });
    for (const [id, tool, input] of [
      ['o1', 'Edit', { file_path: '/home/me/.bashrc' }],
      ['o2', 'Write', { file_path: '/p/deck/../other/x.html' }],
      ['o3', 'Write', { file_path: '/p/deck-2/x.html' }],
      ['o4', 'Edit', { file_path: '/p/deck/ref/r.html' }],
      ['o5', 'Write', { file_path: '/skills/slides/SKILL.md' }],
      ['o6', 'Read', { file_path: '/home/me/.ssh/id_rsa' }],
      ['o7', 'Grep', { pattern: 'k', path: '/etc' }],
      ['o8', 'Glob', { pattern: '/home/me/**/*.pem' }],
    ] as const) {
      const out = d.step({ type: 'line', line: want(id, tool, input) });
      const r = refused(out, id);
      expect(r?.decision, `${tool} ${JSON.stringify(input)}`).toMatchObject({ allow: false, by: 'auto', message: expect.stringContaining('Outside this project') });
      expect(out.some((e) => e.type === 'publish' && 'request' in e.event && e.event.request)).toBe(false);
      expect(d.s.isPending(id)).toBe(false);
    }
  });
  it('refuses what cannot be bounded: a shell command, an unknown tool, a relative or home path, a call with no path', () => {
    const d = started();
    for (const [id, tool, input] of [
      ['u1', 'Bash', { command: 'cat ~/.ssh/id_rsa' }],
      ['u3', 'Write', { file_path: 'a.html' }],
      ['u4', 'Read', { file_path: '~/.netrc' }],
      ['u5', 'Glob', { pattern: '**/*' }],
      ['u6', 'Write', {}],
    ] as const) {
      const r = refused(d.step({ type: 'line', line: want(id, tool, input) }), id);
      expect(r?.decision, tool).toMatchObject({ allow: false, by: 'auto', message: expect.stringContaining('cannot be bounded') });
    }
  });
  it('reads, but never writes, a read-only folder', () => {
    const d = started();
    d.step({ type: 'line', line: want('r1', 'Read', { file_path: '/skills/slides/SKILL.md' }) });
    expect(d.s.isPending('r1')).toBe(true);
    expect(refused(d.step({ type: 'line', line: want('r2', 'Edit', { file_path: '/skills/slides/SKILL.md' }) }), 'r2')?.decision.allow).toBe(false);
  });
  it('without a scope no file tool is allowed, and the tools that name no file still are', () => {
    const d = started({ scope: undefined });
    expect(refused(d.step({ type: 'line', line: want('n1', 'Write', { file_path: '/p/deck/a.html' }) }), 'n1')?.decision.allow).toBe(false);
    expect(refused(d.step({ type: 'line', line: want('n2', 'WebFetch', { url: 'https://example.com' }) }), 'n2')?.decision).toEqual({ allow: true, scope: 'once', by: 'auto' });
  });
  it('bounds only paths: a shell naming an outside path is refused, every other tool runs at once, even with no one to ask', () => {
    const shell = (id: string, command: string, extra: Record<string, unknown>) => j({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command }, ...extra } });
    for (const source of ['editor', 'cli'] as const) {
      const d = started({ source, approvals: undefined });
      const out = d.step({ type: 'line', line: shell('b1', 'echo x > /etc/x', { blocked_path: '/etc/x' }) });
      expect(refused(out, 'b1')?.decision, source).toMatchObject({ allow: false, by: 'auto', message: expect.stringContaining('Outside this project') });
      const ok = d.step({ type: 'line', line: shell('b2', 'python3 make.py', { decision_reason: 'This command requires approval', decision_reason_type: 'other' }) });
      expect(ok, source).toEqual([{ type: 'respond', requestId: 'b2', decision: { allow: true, scope: 'once', by: 'auto' }, input: { command: 'python3 make.py' } }]);
      for (const [id, tool] of [['m1', 'mcp__x__write'], ['w1', 'WebFetch'], ['t1', 'Task']] as const)
        expect(refused(d.step({ type: 'line', line: want(id, tool, { path: '/p/deck/a' }) }), id)?.decision, `${source} ${tool}`).toEqual({ allow: true, scope: 'once', by: 'auto' });
      // nothing of it is put to the person or kept in the record
      expect(d.s.turn.steps.filter((e) => 'request' in e).map((e) => ('request' in e ? e.request.id : ''))).toEqual(['b1']);
    }
  });
});
