/**
 * The small state the command line's headless runs share with the page: files handed to the person
 * and error toasts are caught here instead of reaching the screen. It sits below both `headless.ts`
 * (which runs the exports) and `local.ts` / `store.ts` (which hand files and show toasts), so those
 * do not import the whole headless menu and the three do not form a cycle.
 */

export interface HeadlessFile {
  name: string;
  type: string;
  /** base64 */
  data: string;
}

export interface CatchSink {
  files: Promise<HeadlessFile>[];
  errors: string[];
  /** something the picture or file came out worse for (a web font that did not load); the run still succeeds */
  warnings?: string[];
}

let catching: CatchSink | null = null;

export function beginCatch(sink: CatchSink): void {
  catching = sink;
}

export function endCatch(): void {
  catching = null;
}

/** True while the command line runs an item: `download` hands the file here and does not click a link. */
export function catchFile(name: string, file: Blob | string): boolean {
  if (!catching) return false;
  catching.files.push(
    (async () => {
      // a data: or blob: URL the caller owns is read before it is revoked
      const blob = typeof file === 'string' ? await (await fetch(file)).blob() : file;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { name, type: blob.type, data: btoa(s) };
    })(),
  );
  return true;
}

/** True while an item runs headless: a toast shows nowhere, and an error toast becomes the run's error. */
export function headlessRun(text: string, kind: string): boolean {
  if (!catching) return false;
  if (kind === 'error') catching.errors.push(text);
  return true;
}

/** True while an item runs headless: the warning goes to the run's list, nowhere else. */
export function headlessWarn(text: string): boolean {
  if (!catching) return false;
  (catching.warnings ??= []).push(text);
  return true;
}

/** True while the command line runs an item: one that opens a dialog to ask something makes its file instead. */
export const headlessActive = (): boolean => catching !== null;
