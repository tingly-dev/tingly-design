import { useEffect, useState, type ComponentType } from 'react';

/**
 * Load a component and return it once its chunk is here; null while it loads or when there is none.
 * The loader resolves before the component mounts, which keeps the mount timing the same as the
 * first load rather than letting `React.lazy` resolve synchronously from a warm module cache.
 */
export function useLoadedComponent<P = {}>(
  load: (() => Promise<{ default: ComponentType<P> }>) | null,
): ComponentType<P> | null {
  const [Comp, setComp] = useState<ComponentType<P> | null>(null);
  useEffect(() => {
    setComp(null);
    if (!load) return;
    let alive = true;
    load().then(
      (m) => {
        if (alive) setComp(() => m.default);
      },
      () => {
        // a chunk that failed to load leaves the loading screen; a reload asks for it again
      },
    );
    return () => {
      alive = false;
    };
  }, [load]);
  return Comp;
}
