import { isBoardFile } from './canvas';

// A clipboard request is a description, never a credential. No destination or source text travels with it.
const lifetime = 5 * 60_000;
type Source = { project: string; canvas: string; board: string };
export type PngRequest = { file: string; scale: 1 | 2; until: number; digest: string };

async function digest(file: string, scale: number, until: number, { project, canvas, board }: Source) {
  const bytes = new TextEncoder().encode(JSON.stringify([file, scale, until, project, canvas, board]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

export async function makePngRequest(file: string, scale: 1 | 2, source: Source) {
  const until = Date.now() + lifetime;
  return `td-png:1:${file}:${scale}:${until}:${await digest(file, scale, until, source)}`;
}

export function parsePngRequest(text: string): PngRequest | null {
  if (text.length > 2048) return null;
  const match = /^td-png:1:([^:]+):([12]):(\d{13}):([a-f0-9]{64})$/.exec(text.trim());
  if (!match || !isBoardFile(match[1])) return null;
  return { file: match[1], scale: match[2] === '2' ? 2 : 1, until: Number(match[3]), digest: match[4] };
}

interface Editor {
  current(): Source | undefined;
  approve(): Promise<boolean>;
  render(file: string, scale: number): Promise<string>;
  save(png: string): void;
}

/** One user decision per invocation. Never release a late result, even when a background tab throttles its timers. */
export async function runPngRequest(request: PngRequest, editor: Editor, signal: AbortSignal) {
  const { file, scale, until } = request;
  const remaining = until - Date.now();
  if (remaining <= 0 || remaining > lifetime) return 'expired';
  if (signal.aborted) return 'cancelled';
  let stop!: () => void;
  const stopped = new Promise<'cancelled' | 'expired'>(resolve => {
    stop = () => resolve(signal.aborted ? 'cancelled' : 'expired');
  });
  const timer = setTimeout(stop, remaining);
  signal.addEventListener('abort', stop, { once: true });
  try {
    const before = editor.current();
    if (!before) return 'changed';
    const hash = await digest(file, scale, until, before);
    const check = () => {
      if (signal.aborted) return 'cancelled';
      if (Date.now() >= until) return 'expired';
      const now = editor.current();
      if (hash !== request.digest || !now || now.project !== before.project || now.canvas !== before.canvas || now.board !== before.board) return 'changed';
    };
    const initial = check();
    if (initial) return initial;
    const approved = await Promise.race([editor.approve(), stopped]);
    if (approved !== true) return approved || 'cancelled';
    const changed = check();
    if (changed) return changed;
    const result = await Promise.race([editor.render(file, scale).then(png => ({ png })), stopped]);
    if (typeof result === 'string') return result;
    const stale = check();
    if (stale) return stale;
    editor.save(result.png);
    return 'saved';
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
