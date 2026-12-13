import { isBuiltin } from 'node:module';
import { editor, runtime } from '../graph.mjs';

export function browserSafe({ edges }, fail) {
  const cli = 'packages/import/src/cli.ts';
  for (const [file, deps] of edges) {
    const shared = file.startsWith('packages/');
    if ((!shared && !file.startsWith(editor)) || file === cli) continue;
    for (const edge of deps) {
      if (!runtime(edge)) continue;
      const target = edge.resolved;
      if (edge.coreModule || isBuiltin(edge.module) || edge.module.startsWith('node:')) {
        fail('browser-safe', [file, edge.module], 'Node builtin in browser code');
      } else if (target === cli || target.startsWith('apps/server/') || (shared && target.startsWith('apps/'))) {
        fail('browser-safe', [file, target], 'browser/shared code reaches an application or CLI');
      }
    }
  }
}
