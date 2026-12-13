import { owner } from '../graph.mjs';

export function workspaceDeclared({ workspaces, edges }, fail) {
  for (const [file, deps] of edges) {
    const manifest = workspaces.get(owner(file));
    if (!manifest) continue;
    for (const edge of deps) {
      const target = workspaces.get(owner(edge.resolved));
      const name = target?.name ?? (edge.module.startsWith('@dc/') && owner(edge.module));
      if (!name || name === manifest.name) continue;
      // Private packages also bundle from devDependencies (e.g. @dc/import uses @dc/core).
      const version = manifest.dependencies?.[name] ?? manifest.devDependencies?.[name] ?? manifest.peerDependencies?.[name];
      if (!target || edge.couldNotResolve || !version?.startsWith('workspace:')) {
        fail('workspace-declared', [file, edge.module], `check ${name} exports and workspace: declaration in ${owner(file)}/package.json`);
      }
    }
  }
}
