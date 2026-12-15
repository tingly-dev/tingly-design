// Miniature pnpm workspace. The tests use actual TS sources and a linked package with subpath exports.
import { mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { SDK_SURFACE } from '../../rules/sdk.mjs';

// `missing` names a file the fixture leaves out, to exercise the sdk-public
// rule's "missing SDK module" branch without letting the fixture drift from
// SDK_SURFACE (every other entry is written from that list below).
export function fixture(broken, { missing } = {}) {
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
  const sdkIndex = `${editor}/sdk/index.ts`;
  const contract = 'packages/core/src/contract.ts';
  for (const entry of Object.keys(SDK_SURFACE)) {
    if (entry === missing || entry === sdkIndex || entry === contract) continue;
    put(entry, broken ? 'export const Private = 1' : 'export {}');
  }
  put(sdkIndex, `export { DesignEditor${broken ? ', SpaEditor as Private' : ''} } from './react'`);
  const loaders = ['canvas/Canvas','slides/Slides','docs/Docs','dash/Dash','motion/Motion','ds/Ds'].map(name => {
    const path = `components/${name}App`;
    put(`${editor}/${path}.tsx`, 'export {}');
    return broken && name === 'docs/Docs' ? `import './${path}'` : `void import('./${path}')`;
  });
  put(`${editor}/Console.tsx`, loaders.join(';'));
  put('packages/core/src/theme.ts', broken ? `void import('node:fs'); import 'path'; import type { X } from '@dc/missing'; import '../../../apps/editor/src/sdk/react'` : `import type { Stats } from 'node:fs'`);
  if (contract !== missing) put(contract, broken ? `export * from './theme'` : `export interface Health {}`);
  put('packages/api-client/package.json', '{"name":"@dc/api-client"}');
}
