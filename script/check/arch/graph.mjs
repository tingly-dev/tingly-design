import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { cruise } from 'dependency-cruiser';
import config from '../../../.dependency-cruiser.cjs';

export const editor = 'apps/editor/src/';
export const owner = file => file.split('/').slice(0, 2).join('/');
export const runtime = edge => !edge.dependencyTypes.includes('type-only');

export async function graph() {
  const workspaces = new Map();
  for (const base of ['apps', 'packages']) {
    for (const name of readdirSync(base)) {
      const dir = `${base}/${name}`;
      if (existsSync(`${dir}/package.json`) && existsSync(`${dir}/src`)) {
        workspaces.set(dir, JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')));
      }
    }
  }
  // Resolve pnpm symlinks and exports (including wildcard subpaths) back to source.
  const { output } = await cruise([...workspaces.keys()].map(dir => `${dir}/src`),
    { ...config.options, outputType: 'json' },
    { tsConfig: 'tsconfig.base.json', exportsFields: ['exports'], conditionNames: ['import', 'default'] });
  const edges = new Map(JSON.parse(output).modules.map(m => [m.source, m.dependencies]));
  return { workspaces, edges };
}

// Breadth first: keep one shortest diagnostic path even through barrels and cycles.
export function paths(edges, root, includeLazy = false) {
  const found = new Map([[root, [root]]]);
  for (const [source, chain] of found) {
    for (const edge of edges.get(source) ?? []) {
      if (!runtime(edge) || (!includeLazy && edge.dynamic) || found.has(edge.resolved)) continue;
      found.set(edge.resolved, [...chain, edge.resolved]);
    }
  }
  return found;
}
