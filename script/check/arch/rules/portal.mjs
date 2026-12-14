import { editor, paths } from '../graph.mjs';
import { kinds } from './kinds.mjs';

export function portalStatic({ edges }, fail) {
  const root = `${editor}main.tsx`;
  if (!edges.has(root)) fail('portal-static', [root], 'missing SPA entry');
  for (const [file, chain] of paths(edges, `${editor}sdk/create.tsx`, true)) {
    if (file.startsWith(`${editor}store/`) || file === `${editor}Console.tsx` ||
        file === `${editor}components/launcher/Preview.tsx` || file === `${editor}api.ts` ||
        (file.startsWith('packages/portal/src/') && !file.endsWith('/kinds.tsx'))) {
      fail('portal-static', chain, 'creation must work with just a client and kind metadata');
    }
  }
  for (const [file, chain] of paths(edges, root)) {
    if (file.startsWith(`${editor}store/`) || file === `${editor}Console.tsx` || kinds.includes(file)) {
      fail('portal-static', chain, 'keep the editor behind a dynamic import');
    }
  }
}
