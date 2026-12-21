/**
 * The frames' asset revisions. A picture, font or sound changed outside the editor gets a new
 * revision of its own (`assetRevs`), and only a frame whose files name it asks for it again
 * (`frameRev`): one picture an agent saves no longer redraws every artboard and fetches every
 * picture of the project again. `assetRev` still counts every outside change, for the lists that
 * show the folder (the files pane, search). The burst is debounced here; the store applies it
 * through `AssetsCtx.bump`, so this module imports nothing and cannot cycle back into `store.ts`.
 */

export interface AssetsState {
  /** counts the outside changes to the project's files beside the editor's own (the files pane and search list again) */
  assetRev: number;
  /** the revision each changed asset path got (`uploads/a.png` → 3); a path never changed is absent */
  assetRevs: Record<string, number>;
}

export function assetsInitial(): AssetsState {
  return { assetRev: 0, assetRevs: {} };
}

export interface AssetsCtx {
  /** add one to the store's asset revision and give it to these paths */
  bump(paths: string[]): void;
}

/** Apply a burst: the new revision, given to every path the burst touched. */
export function bumpedState(s: AssetsState, paths: string[]): AssetsState {
  const assetRev = s.assetRev + 1;
  if (!paths.length) return { assetRev, assetRevs: s.assetRevs };
  const assetRevs = { ...s.assetRevs };
  for (const p of paths) assetRevs[p] = assetRev;
  return { assetRev, assetRevs };
}

let assetTimer: ReturnType<typeof setTimeout> | undefined;
let burst = new Set<string>();

/** An import or an agent can touch many pictures in a burst; the frames redraw once after it. */
export function cancelAssetRev(): void {
  clearTimeout(assetTimer);
  burst = new Set();
}

/** `path`: the asset that changed; none for a change only the folder's lists show. */
export function bumpAssetRev(ctx: AssetsCtx, path?: string): void {
  clearTimeout(assetTimer);
  if (path) burst.add(path.replace(/^\.?\//, ''));
  assetTimer = setTimeout(() => {
    const paths = [...burst];
    burst = new Set();
    ctx.bump(paths);
  }, 150);
}

/**
 * The revision a frame draws its files at: the newest one among the changed assets its texts name
 * (by path, or by file name for a path a script puts together), 0 when none changed. 0 is the plain
 * address, so a frame whose assets never changed keeps its pictures' addresses, and its drawing.
 */
export function frameRev(revs: Record<string, number>, texts: readonly (string | undefined)[]): number {
  let rev = 0;
  for (const [path, r] of Object.entries(revs)) {
    if (r <= rev) continue;
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (texts.some((t) => !!t && (t.includes(path) || (!!name && t.includes(name))))) rev = r;
  }
  return rev;
}
