/**
 * The frames' asset revision: a counter bumped when pictures or fonts changed outside the editor,
 * so every frame drawing them asks for the new file. The burst is debounced here; adding one to the
 * store's counter stays with the store and arrives as `AssetsCtx.bump`, so this module imports
 * nothing and cannot cycle back into `store.ts`.
 */

export interface AssetsState {
  /** counts the outside changes to pictures and fonts, so frames drawing them ask for the new file (api.frameBase) */
  assetRev: number;
}

export function assetsInitial(): AssetsState {
  return { assetRev: 0 };
}

export interface AssetsCtx {
  /** add one to the store's asset revision */
  bump(): void;
}

let assetTimer: ReturnType<typeof setTimeout> | undefined;

/** An import or an agent can touch many pictures in a burst; the frames redraw once after it. */
export function cancelAssetRev(): void { clearTimeout(assetTimer); }

export function bumpAssetRev(ctx: AssetsCtx): void {
  cancelAssetRev();
  assetTimer = setTimeout(ctx.bump, 150);
}
