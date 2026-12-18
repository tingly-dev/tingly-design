import { describe, it, expect, vi } from 'vitest';
import { PNG } from 'pngjs';
import { PngQueue, verifyPng } from '../src/pngQueue';

const job = { project: 'demo', file: 'Main.dc.html', scale: 2 as const, revision: 'a'.repeat(64), width: 8, height: 6 };
const png = PNG.sync.write(new PNG({ width: 8, height: 6 }));

describe('one authorized PNG worker per fallback', () => {
  it('leases once and ignores a foreign or replayed reply', async () => {
    const queue = new PngQueue();
    const a = new AbortController(), b = new AbortController();
    const first = queue.wait('demo', a.signal), second = queue.wait('demo', b.signal);
    const result = queue.draw(job, a.signal);
    const task = (await first)!;
    expect(task).toMatchObject(job);
    expect(queue.finish('other', task.id, png)).toBe(false);
    expect(queue.finish('demo', task.id, png)).toBe(true);
    expect(queue.finish('demo', task.id, png)).toBe(false);
    expect(await result).toEqual(png);
    b.abort();
    expect(await second).toBeNull();
  });
  it('removes disconnected and cancelled waiters and drops late results', async () => {
    const queue = new PngQueue();
    const gone = new AbortController();
    const wait = queue.wait('demo', gone.signal);
    gone.abort();
    expect(await wait).toBeNull();
    const caller = new AbortController();
    await expect(queue.draw(job, caller.signal)).rejects.toThrow('unavailable');
    const next = queue.wait('demo', caller.signal);
    const result = queue.draw(job, caller.signal);
    const task = (await next)!;
    caller.abort();
    await expect(result).rejects.toThrow();
    expect(queue.finish('demo', task.id, png)).toBe(false);
  });
  it('bounds a disconnected worker', async () => {
    vi.useFakeTimers();
    try {
      const queue = new PngQueue();
      const signal = new AbortController().signal;
      const wait = queue.wait('demo', signal);
      const result = queue.draw(job, signal);
      const task = (await wait)!;
      vi.advanceTimersByTime(90_000);
      await expect(result).rejects.toThrow('timeout');
      expect(queue.finish('demo', task.id, png)).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
  it('rejects the wrong dimensions, truncated data and bad CRCs', () => {
    expect(verifyPng(job, png)).toBe(true);
    expect(verifyPng({ ...job, width: 9 }, png)).toBe(false);
    expect(verifyPng(job, png.subarray(0, 32))).toBe(false);
    const broken = Buffer.from(png);
    broken[broken.length - 1] ^= 1;
    expect(verifyPng(job, broken)).toBe(false);
  });
});
