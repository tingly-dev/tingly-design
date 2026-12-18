import type { ComponentType, ReactNode } from 'react';
import { resolveSurface, type Health, type SurfaceDefinition } from '@dc/core';
import type { hostAdapter } from './host';

// Product wrappers own navigation and identity. They get the mounted content, never a store.
type Frame = ComponentType<{
  definition: SurfaceDefinition;
  host: typeof hostAdapter;
  health: Health | null;
  children: ReactNode;
}>;

// Register a product and its thin frame together. Imports here must stay store-free.
const variants: (SurfaceDefinition & { Frame: Frame })[] = [];
const resolved = resolveSurface(location.search, variants);
export const route = { ...resolved, Frame: variants.find(v => v === resolved.definition)?.Frame };
export type PreviewRoute = typeof route;
