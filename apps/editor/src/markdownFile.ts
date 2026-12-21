/**
 * A Markdown file picked in the browser, which the server never sees (`.design/standalone-markdown.md`;
 * `tingly-design open <file.md>` instead makes a full doc of the file). Two sources, one page (`MarkdownFileApp`):
 *
 * - `handle`: a file picked in a browser that can write files (the File System Access API); saved in place
 *   once the browser grants it, compared with the file's modified time first.
 * - `download`: a file picked in a browser that cannot; Save hands back a copy.
 */
import { download } from './local';
import { t } from './i18n';

export interface MarkdownFileText {
  text: string;
  version: string;
  writable: boolean;
}

export interface MarkdownSource {
  kind: 'handle' | 'download';
  name: string;
  load(): Promise<MarkdownFileText>;
  /** write `text` over the file when it still holds `baseVersion`; the new version. Throws `MarkdownConflict` when it does not. */
  save(text: string, baseVersion: string): Promise<string>;
  /** the file's version now, to notice a change made outside; null when the source cannot tell */
  peek(): Promise<string | null>;
  /** whether a save may run on its own after an edit (a browser file asks for permission on a click first) */
  autosave(): Promise<boolean>;
  /** the address a picture written relative to the file is drawn from */
  resolveImage(src: string): string;
}

/** The file changed since it was read: what it holds now. */
export class MarkdownConflict extends Error {
  constructor(
    public text: string,
    public version: string,
  ) {
    super('changed');
  }
}

/** The File System Access API's file handle, as far as this page uses it. */
interface FileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
  queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
}

const versionOfFile = (f: File) => `${f.lastModified}:${f.size}`;

export function handleSource(handle: FileHandle): MarkdownSource {
  const granted = async () => (await handle.queryPermission?.({ mode: 'readwrite' })) === 'granted';
  return {
    kind: 'handle',
    name: handle.name,
    async load() {
      const f = await handle.getFile();
      return { text: await f.text(), version: versionOfFile(f), writable: true };
    },
    async save(text, baseVersion) {
      if (!(await granted()) && (await handle.requestPermission?.({ mode: 'readwrite' })) !== 'granted') throw new Error(t('mdfile.permission'));
      const now = await handle.getFile();
      if (versionOfFile(now) !== baseVersion) throw new MarkdownConflict(await now.text(), versionOfFile(now));
      const w = await handle.createWritable();
      await w.write(text);
      await w.close();
      return versionOfFile(await handle.getFile());
    },
    peek: async () => versionOfFile(await handle.getFile()),
    autosave: granted,
    // the browser gave this one file, not its folder: a picture beside it cannot be read
    resolveImage: (s) => s,
  };
}

export function downloadSource(file: File): MarkdownSource {
  return {
    kind: 'download',
    name: file.name,
    load: async () => ({ text: await file.text(), version: '0', writable: true }),
    async save(text) {
      download(file.name, text, 'text/markdown');
      return '0';
    },
    peek: async () => null,
    autosave: async () => false,
    resolveImage: (s) => s,
  };
}

const ACCEPT = { 'text/markdown': ['.md', '.markdown', '.mdown', '.mkd'] };

/** Ask for a Markdown file: one the browser lets this page write when it can, else one it reads only. Null when nothing was picked. */
export async function pickMarkdownFile(): Promise<MarkdownSource | null> {
  const w = window as unknown as { showOpenFilePicker?: (o: unknown) => Promise<FileHandle[]> };
  if (w.showOpenFilePicker) {
    try {
      const [handle] = await w.showOpenFilePicker({ multiple: false, types: [{ description: t('mdfile.pickType'), accept: ACCEPT }] });
      return handle ? handleSource(handle) : null;
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return null;
      throw e;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = Object.values(ACCEPT).flat().join(',') + ',text/markdown';
    input.onchange = () => resolve(input.files?.[0] ? downloadSource(input.files[0]) : null);
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
