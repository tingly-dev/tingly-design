import { describe, expect, it } from 'vitest';
import { compactTranscript, isTurn, OMITTED_KIND, parseTranscript, requestsOf, sayEntry, toolResultEntry, toolUseEntry, trimTurn, TRANSCRIPT_LIMITS, type Turn } from '../src';

const turn = (id: string, extra: Partial<Turn> = {}): Turn => ({ id, agent: 'claude', prompt: `ask ${id}`, source: 'editor', state: 'done', startedAt: 1, entries: [], files: [], ...extra });
const lines = (...t: Turn[]) => t.map((x) => JSON.stringify(x)).join('\n') + '\n';

describe('parseTranscript', () => {
  it('keeps the last line of a turn in the place of its first', () => {
    const got = parseTranscript(lines(turn('a', { state: 'running' }), turn('b'), turn('a', { answer: 'done it' })));
    expect(got.map((t) => t.id)).toEqual(['a', 'b']);
    expect(got[0].answer).toBe('done it');
  });
  it('skips damaged and foreign lines', () => {
    const got = parseTranscript(`{"id":"x"}\nnot json\n${JSON.stringify(turn('ok'))}\n{`);
    expect(got.map((t) => t.id)).toEqual(['ok']);
  });
  it('returns the newest `limit` turns', () => {
    const got = parseTranscript(lines(turn('1'), turn('2'), turn('3')), 2);
    expect(got.map((t) => t.id)).toEqual(['2', '3']);
  });
});

describe('isTurn', () => {
  it('needs the fields the panel draws', () => {
    expect(isTurn(turn('a'))).toBe(true);
    expect(isTurn({ ...turn('a'), source: 'web' })).toBe(false);
    expect(isTurn({ ...turn('a'), entries: undefined })).toBe(false);
    expect(isTurn(null)).toBe(false);
  });
});

describe('trimTurn', () => {
  it('cuts long text', () => {
    const t = trimTurn(turn('a', { prompt: 'x'.repeat(10_000), answer: 'y'.repeat(10_000) }));
    expect(t.prompt).toHaveLength(TRANSCRIPT_LIMITS.text);
    expect(t.answer).toHaveLength(TRANSCRIPT_LIMITS.text);
  });
  it('folds the middle of a long run into a count', () => {
    const entries = Array.from({ length: 1000 }, (_, i) => sayEntry(`s${i}`, i));
    const t = trimTurn(turn('a', { entries }));
    expect(t.entries).toHaveLength(TRANSCRIPT_LIMITS.entries);
    const gap = t.entries.find((e) => e.kind === OMITTED_KIND)!;
    expect(gap.payload).toEqual({ count: 1000 - (TRANSCRIPT_LIMITS.entries - 1) });
    expect(t.entries[0].content).toBe('s0');
    expect(t.entries.at(-1)!.content).toBe('s999');
  });
  it('leaves a short turn alone', () => expect(trimTurn(turn('a'))).toEqual(turn('a')));
});

describe('compactTranscript', () => {
  it('writes one line per turn, the newest turns only', () => {
    const many = Array.from({ length: TRANSCRIPT_LIMITS.turns + 5 }, (_, i) => turn(String(i)));
    const text = compactTranscript(many);
    expect(text.trimEnd().split('\n')).toHaveLength(TRANSCRIPT_LIMITS.turns);
    expect(parseTranscript(text)[0].id).toBe('5');
  });
});

describe('entries', () => {
  it('keeps a call\'s input cut to a size, with the file it names as the person knows it', () => {
    const e = toolUseEntry('t1', 'Write', { file_path: '/p/deck/a.html', content: 'x'.repeat(5000) }, { kind: 'edit', op: 'write', target: 'a.html', changed: 'a.html' }, 0, '/root', '/p/deck');
    expect(e).toMatchObject({ kind: 'tool_use', content: 'Write', request_id: 't1', clipped: true, payload: { file_path: 'a.html' } });
    expect((e.payload as { content: string }).content).toHaveLength(TRANSCRIPT_LIMITS.input);
  });
  it('keeps what a call gave back cut to a size, and says when it failed', () => {
    expect(toolResultEntry('t1', 'no', true, 0)).toEqual({ kind: 'tool_result', content: 'no', request_id: 't1', payload: { is_error: true }, timestamp: new Date(0).toISOString() });
    expect(toolResultEntry('t1', 'y'.repeat(9000), false, 0)).toMatchObject({ clipped: true, content: 'y'.repeat(TRANSCRIPT_LIMITS.result) });
  });
});

describe('a record kept before entries', () => {
  const old = {
    id: 'o',
    agent: 'claude',
    prompt: 'Make it blue',
    source: 'cli',
    state: 'done',
    continued: false,
    startedAt: 1000,
    endedAt: 9000,
    answer: 'Blue now, all of it.',
    files: ['a.html'],
    steps: [
      { step: { kind: 'edit', op: 'edit', target: 'a.html', changed: 'a.html' }, at: 2000 },
      { toolError: { tool: 'Edit', message: 'denied' }, at: 2100 },
      { interject: 'also bold', state: 'read', at: 2200 },
      { request: { id: 'q1', kind: 'approval', tool: 'WebFetch', input: { url: 'u' } }, at: 3000 },
      { decision: { id: 'q1', allow: false, by: 'auto' }, at: 3001 },
      { omitted: 4 },
      { say: 'Blue now', at: 8000 },
    ],
  };
  it('is read as entries: what it kept is kept', () => {
    const [t] = parseTranscript(JSON.stringify(old) + '\n');
    expect(t).not.toHaveProperty('steps');
    expect(t.entries.map((e) => e.kind ?? e.role)).toEqual(['command', 'user', 'tool_use', 'tool_result', 'user', 'approval_request', 'approval_response', OMITTED_KIND, 'assistant', 'assistant']);
    expect(t.entries[2]).toMatchObject({ content: 'Edit', payload: { file_path: 'a.html' }, step: { changed: 'a.html' } });
    expect(t.entries[3]).toMatchObject({ request_id: t.entries[2].request_id, content: 'denied', payload: { is_error: true } });
    expect(t.entries[4]).toMatchObject({ content: 'also bold', delivery: 'read' });
    expect(t.entries[6]).toMatchObject({ content: 'denied', auto: true });
    expect(t.entries[7].payload).toEqual({ count: 4 });
    // the answer says more than the last reply: both are kept
    expect(t.entries.slice(-2).map((e) => e.content)).toEqual(['Blue now', 'Blue now, all of it.']);
    // an answer that is the last reply is kept once
    const same = parseTranscript(JSON.stringify({ ...old, answer: 'Blue now' }))[0];
    expect(same.entries.at(-1)!.content).toBe('Blue now');
    expect(same.entries.at(-2)!.kind).toBe(OMITTED_KIND);
    expect(requestsOf(t.entries)).toEqual([{ request: old.steps[3].request, decision: old.steps[4].decision }]);
  });
  it('is written in today\'s shape when the file is compacted', () => {
    const text = compactTranscript(parseTranscript(JSON.stringify(old)));
    expect(JSON.parse(text)).toHaveProperty('entries');
    expect(JSON.parse(text)).not.toHaveProperty('steps');
  });
});
