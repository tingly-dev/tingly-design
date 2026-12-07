/**
 * What a kind's own store hears when project files change, without the store importing that kind.
 * `store.ts` emits; `components/dash/dash.ts` and `components/ds/ds.ts` register when they load.
 * A kind that is not loaded has nobody to tell, which is the same as before (nothing observable).
 */
let assets: (() => void) | null = null;
let data: ((path?: string) => void) | null = null;

/** A design-system picture or font changed: installed systems refresh their faces. */
export function setAssetsChanged(fn: () => void): void {
  assets = fn;
}

/** A dashboard's data file changed: the open dashboard re-reads it. */
export function setDataChanged(fn: (path?: string) => void): void {
  data = fn;
}

export function emitAssetsChanged(): void {
  assets?.();
}

export function emitDataChanged(path?: string): void {
  data?.(path);
}
