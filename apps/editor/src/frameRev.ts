import { useMemo } from 'react';
import { useStore } from './store';
import { frameRev } from './store/assets';

/**
 * The asset revision a frame draws at: moves only when an asset its texts name changed
 * (`store/assets.ts`). Pass a memoized `texts`: it is looked through only when it or the
 * revisions change, not on every store update.
 */
export function useFrameRev(texts: readonly (string | undefined)[]): number {
  const revs = useAssetRevs();
  return useMemo(() => frameRev(revs, texts), [revs, texts]);
}

/** Every asset path's own revision, for the pictures a protected host reads into a frame. */
export function useAssetRevs(): Record<string, number> {
  return useStore((s) => s.assetRevs);
}
