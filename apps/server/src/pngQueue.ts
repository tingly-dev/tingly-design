import { randomUUID } from 'node:crypto';
import { PNG } from 'pngjs';
import type { PngTask } from '@dc/core';

export const MAX_PNG = 32 * 1024 * 1024;
type Job = Omit<PngTask, 'id'>;

/** Bound the decoded surface before allowing the decoder to allocate its pixel buffer. */
export function verifyPng(job: Job, bytes: Buffer): boolean {
  if (bytes.length < 45 || bytes.length > MAX_PNG || job.width * job.height > 32_000_000 ||
      bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(8) !== 13 ||
      bytes.readUInt32BE(16) !== job.width || bytes.readUInt32BE(20) !== job.height || bytes[24] !== 8 || bytes[28] !== 0) return false;
  // Reject duplicate image headers, truncated chunks and any payload following IEND.
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    if (offset !== 8 && type === 'IHDR') return false;
    offset += 12 + bytes.readUInt32BE(offset);
    if (type === 'IEND') break;
  }
  if (offset !== bytes.length || bytes.toString('ascii', offset - 8, offset - 4) !== 'IEND') return false;
  try {
    const png = PNG.sync.read(bytes, { checkCRC: true });
    return png.width === job.width && png.height === job.height && png.data.length === job.width * job.height * 4;
  } catch { return false; }
}

/** One pending long poll per idle window. A job is never broadcast or reassigned. */
export class PngQueue {
  private idle = new Map<(task: PngTask | null) => void, string>();
  private active = new Map<string, { job: Job; complete: (result: Buffer | string) => void }>();

  wait(project: string, signal: AbortSignal): Promise<PngTask | null> {
    if (signal.aborted || this.idle.size >= 16) return Promise.resolve(null);
    return new Promise(resolve => {
      const take = (task: PngTask | null) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', disconnect);
        this.idle.delete(take);
        resolve(task);
      };
      const disconnect = () => take(null);
      const timer = setTimeout(disconnect, 20_000);
      this.idle.set(take, project);
      signal.addEventListener('abort', disconnect, { once: true });
    });
  }

  async draw(job: Job, signal: AbortSignal): Promise<Buffer> {
    signal.throwIfAborted();
    const take = [...this.idle].find(([, project]) => project === job.project)?.[0];
    if (!take || this.active.size >= 4) throw new Error('unavailable');
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const cancel = () => complete('cancelled');
      const timer = setTimeout(() => complete('timeout'), 60_000);
      const complete = (result: Buffer | string) => {
        clearTimeout(timer);
        this.active.delete(id);
        signal.removeEventListener('abort', cancel);
        if (typeof result === 'string') reject(new Error(result));
        else resolve(result);
      };
      this.active.set(id, { job, complete });
      signal.addEventListener('abort', cancel, { once: true });
      take({ ...job, id });
    });
  }

  finish(project: string, id: string, result: Buffer | 'changed' | 'failed'): boolean {
    const entry = this.active.get(id);
    if (!entry || entry.job.project !== project) return false;
    entry.complete(typeof result === 'string' || verifyPng(entry.job, result) ? result : 'invalid');
    return true;
  }
}
