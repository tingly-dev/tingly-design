import type { FileState } from './apiTypes';

/** Protocol v1 only accepts an indexed board. The only response is PNG bytes or a fixed failure code. */
export interface PngTask {
  id: string;
  project: string;
  file: string;
  scale: 1 | 2;
  width: number;
  height: number;
  revision: string;
}

/** Hash the same saved file manifest on the command, broker and editor. Never include pending edits. */
export async function pngRevision(files: Record<string, FileState>): Promise<string> {
  const manifest = Object.keys(files).sort().map(path => [path, files[path].version]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(manifest)));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface PngWorker {
  project: string;
  next(signal: AbortSignal): Promise<PngTask | null>;
  reply(id: string, result: Blob | 'changed' | 'failed', signal: AbortSignal): Promise<void>;
}
