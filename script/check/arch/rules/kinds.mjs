import { editor, paths } from '../graph.mjs';

export const kinds = ['canvas/Canvas', 'slides/Slides', 'ds/Ds', 'dash/Dash', 'docs/Docs', 'motion/Motion']
  .map(name => `${editor}components/${name}App.tsx`);

export function kindLazy({ edges }, fail) {
  const root = `${editor}Console.tsx`;
  const eager = paths(edges, root);
  const reachable = paths(edges, root, true);
  for (const file of kinds) {
    if (eager.has(file)) fail('kind-lazy', eager.get(file), 'load this kind dynamically');
    else if (!reachable.has(file)) fail('kind-lazy', [root, file], 'missing lazy path');
    for (const other of paths(edges, file).values()) {
      if (other.length > 1 && kinds.includes(other.at(-1))) fail('kind-lazy', other, 'another kind loads eagerly');
    }
  }
}
