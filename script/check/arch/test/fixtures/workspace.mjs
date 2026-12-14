// Miniature pnpm workspace. Both tests use actual TS sources and a linked package with subpath exports.
import { mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { dirname } from 'node:path';

export function fixture(broken) {
  function put(file, text) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  put('tsconfig.base.json', JSON.stringify({ compilerOptions: { paths: { '~/*': ['apps/editor/src/*'] } } }));
  const editor = 'apps/editor/src';
  put('apps/editor/package.json', JSON.stringify({ name: '@dc/editor', dependencies: { '@dc/core': 'workspace:*' } }));
  put('packages/core/package.json', JSON.stringify({ name: '@dc/core', exports: { './theme': './src/theme.ts' } }));
  mkdirSync('node_modules/@dc', { recursive: true });
  symlinkSync(`${process.cwd()}/packages/core`, 'node_modules/@dc/core', 'junction');
  put(`${editor}/main.tsx`, `import './App'; import type { State } from './store'; void import('./store')`);
  put(`${editor}/store/index.ts`, 'export interface State {}');
  put(`${editor}/App.tsx`, `import '@dc/core/theme'; void import('./sdk/react'); ${broken ? "import '~/bridge'" : ''}`);
  put(`${editor}/bridge.ts`, `export * from './store'`);
  put(`${editor}/sdk/react.tsx`, `import '../Console'; export const DesignEditor = 1, SpaEditor = 2`);
  for (const entry of ['create', 'preview']) {
    put(`${editor}/sdk/${entry}.tsx`, broken ? 'export const Private = 1' : 'export {}');
  }
  put(`${editor}/sdk/index.ts`, `export { DesignEditor${broken ? ', SpaEditor as Private' : ''} } from './react'`);
  const loaders = ['canvas/Canvas','slides/Slides','docs/Docs','dash/Dash','motion/Motion','ds/Ds'].map(name => {
    const path = `components/${name}App`;
    put(`${editor}/${path}.tsx`, 'export {}');
    return broken && name === 'docs/Docs' ? `import './${path}'` : `void import('./${path}')`;
  });
  put(`${editor}/Console.tsx`, loaders.join(';'));
  put('packages/core/src/theme.ts', broken ? `void import('node:fs'); import 'path'; import type { X } from '@dc/missing'; import '../../../apps/editor/src/sdk/react'` : `import type { Stats } from 'node:fs'`);
  put('packages/core/src/contract.ts', broken ? `export * from './theme'` : `export interface Health {}`);
  put('packages/editor-kit/src/components/ProjectKinds.tsx', 'export function ProjectKindIcon() {}');
  put('packages/api-client/package.json', '{"name":"@dc/api-client"}');
  put('packages/api-client/src/client.ts', 'export function createDesignClient() {}');
}
