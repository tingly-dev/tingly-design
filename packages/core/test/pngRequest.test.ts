import { describe, expect, it, vi } from 'vitest';
import { makePngRequest, parsePngRequest, runPngRequest } from '../src/pngRequest';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { resolve, reject, promise };
}

const file = 'Main.dc.html';
const source = { project: 'private', canvas: 'index', board: 'secret' };
async function fixture(scale: 1 | 2 = 2) {
  const code = await makePngRequest(file, scale, source);
  const request = parsePngRequest(code)!;
  const editor = {
    current: () => source as typeof source | undefined,
    approve: vi.fn(async () => true),
    render: vi.fn(async (_file: string, _scale: number) => 'png'),
    save: vi.fn(),
  };
  const controller = new AbortController();
  return { code, request, editor, controller, run: () => runPngRequest(request, editor, controller.signal) };
}

describe('local Canvas PNG request', () => {
  it.each([1, 2] as const)('authorizes one download at %ix, without sharing sources', async scale => {
    const { code, editor, run } = await fixture(scale);
    expect(code).not.toMatch(/private|secret/);
    expect(await run()).toBe('saved');
    expect(editor.approve).toHaveBeenCalledOnce();
    expect(editor.render).toHaveBeenCalledWith(file, scale);
    expect(editor.save).toHaveBeenCalledExactlyOnceWith('png');
    expect(parsePngRequest(code + 'x')).toBeNull();
    expect(parsePngRequest(code.replace('td-png:1:', 'td-png:2:'))).toBeNull();
  });
  it.each(['project', 'canvas', 'board'])('rejects changed %s before asking', async key => {
    const { editor, run } = await fixture();
    editor.current = () => ({ ...source, [key]: 'different' });
    expect(await run()).toBe('changed');
    expect(editor.approve).not.toHaveBeenCalled();
  });
  it('rejects a change while approving or rendering', async () => {
    for (const phase of ['approve', 'render'] as const) {
      const { editor, run } = await fixture();
      const change = () => { editor.current = () => undefined; };
      if (phase === 'approve') editor.approve.mockImplementation(async () => { change(); return true; });
      else editor.render.mockImplementation(async () => { change(); return 'png'; });
      expect(await run()).toBe('changed');
      expect(editor.save).not.toHaveBeenCalled();
    }
  });
  it('does not render when denied', async () => {
    const { editor, run } = await fixture();
    editor.approve.mockResolvedValue(false);
    expect(await run()).toBe('cancelled');
    expect(editor.render).not.toHaveBeenCalled();
  });
  it.each(['expired','cancelled','failed'])('settles and discards late bytes when %s', async outcome => {
    const { controller, editor, run, request } = await fixture();
    vi.useFakeTimers();
    try {
      const started = deferred<void>();
      const late = deferred<string>();
      editor.render.mockImplementation(() => { started.resolve(); return late.promise; });
      const result = run();
      await started.promise;
      if (outcome === 'cancelled') controller.abort();
      if (outcome === 'expired') vi.advanceTimersByTime(request.until - Date.now() + 1);
      if (outcome === 'failed') late.reject(new Error('render error'));
      expect(await result).toBe(outcome);
      late.resolve('png');
      expect(vi.getTimerCount()).toBe(0);
      expect(editor.save).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
});
