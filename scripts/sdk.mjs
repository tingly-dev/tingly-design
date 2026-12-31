import ts from 'typescript';
import { cpSync, readdirSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { build } from 'esbuild';

const ENTRY_POINTS = { client: 'packages/api-client/src/client.ts', contract: 'packages/core/src/contract.ts' };

/** Separate browser graph: never use the CLI build's platform, banner or externals. */
export async function buildSdk(root, outdir) {
  const entryPoints = ENTRY_POINTS;
  const { metafile } = await build({
    absWorkingDir: root, entryPoints, outdir, bundle: true, platform: 'browser', format: 'esm',
    target: 'es2022', splitting: true, metafile: true, minify: true,
    alias: { '@dc/core': './packages/core/src/apiContract.ts' },
  });
  for (const file of Object.keys(metafile.inputs)) {
    if (!file.startsWith('packages/')) throw new Error(`Unexpected SDK input: ${file}`);
  }

  // the editor's library build, made by `pnpm build` (apps/editor's vite.sdk.config.ts) and served to the standalone page from there
  cpSync(join(root, 'apps/editor/dist/sdk'), outdir, { recursive: true });
  // Sidebar entry: no editor chunks, React belongs to the host. Core's kinds.d.ts is
  // already part of the HTTP contract tree; don't shadow it with the UI declaration.
  const projectKinds = join(root, 'packages/editor-kit/src/components/ProjectKinds.tsx');
  await build({ entryPoints: [projectKinds], outdir, platform: 'browser', bundle: true,
    external: ['react'], format: 'esm', target: 'es2022', minify: true });
  // Portal blocks: React (and react-dom's portal) belong to the host; no editor, no store, no MUI.
  const portal = join(root, 'apps/editor/src/sdk/portal.ts');
  const portalBuild = await build({
    absWorkingDir: root, entryPoints: [portal], outdir, entryNames: 'portal', chunkNames: 'portal-[hash]', splitting: true, bundle: true, platform: 'browser', format: 'esm',
    target: 'es2022', minify: true, metafile: true, external: ['react', 'react-dom', 'react/jsx-runtime'],
    // the barrel would pull the whole domain; the blocks need only the capability check
    plugins: [{ name: 'portal-core', setup(b) { b.onResolve({ filter: /^@dc\/core$/ }, ({ importer }) => ({
      // apiTypes has no runtime values: the list helpers portal re-exports (declared in portal.d.ts) come from their own module
      path: join(root, /portal(Index\.ts|Toolbar\.tsx)$/.test(importer) ? 'packages/core/src/launcherList.ts' : 'packages/core/src/apiTypes.ts'),
    })); } }], jsx: 'automatic',
  });
  for (const file of Object.keys(portalBuild.metafile.inputs)) {
    if (/^(apps\/editor\/src\/(?!sdk\/portal)|apps\/server|packages\/(sandbox|export|import|api-client|ui)\/)|node_modules\/@mui|node_modules\/@emotion/.test(file)) throw new Error(`Unexpected portal dependency: ${file}`);
  }
  const preview = join(root, 'apps/editor/src/sdk/preview.tsx');
  const cards = await build({
    absWorkingDir: root, entryPoints: [preview], outdir, bundle: true, platform: 'browser', format: 'esm',
    target: 'es2022', splitting: true, metafile: true, minify: true, external: ['react'],
    chunkNames: 'preview-[hash]',
    // Importing the barrel from both entries hoists even the lazy parsers into the initial graph.
    plugins: [{ name: 'preview-core', setup(build) {
      build.onResolve({ filter: /^@dc\/core$/ }, ({ importer }) => importer.endsWith('previewFiles.ts')
        ? { path: join(root, 'packages/core/src/launcher.ts') }
        : { path: 'card-core', namespace: 'preview-core' });
      // The card needs the slide stylesheet and the size limit, not the barrel.
      build.onLoad({ filter: /^card-core$/, namespace: 'preview-core' }, () => ({
        resolveDir: join(root, 'packages/core/src'), loader: 'ts',
        contents: "export * from './slideBase'; export { SIZE_RANGE } from './boardSizes';",
      }));
    } }],
  });
  for (const output of Object.values(cards.metafile.outputs)) {
    for (const file of Object.keys(output.inputs)) {
      if (!/^(apps\/editor\/src\/(sdk\/preview(Files)?\.tsx?|components\/launcher\/PreviewParts\.tsx)|packages\/core\/|node_modules\/|preview-core:)/.test(file)) {
        throw new Error(`Unexpected card preview dependency: ${file}`);
      }
    }
  }
  emitSdkTypes(root, outdir);
  const entries = Object.fromEntries(Object.keys(ENTRY_POINTS).map(name => [`./${name}`, {
    types: `./sdk/${name}.d.ts`, import: `./sdk/${name}.js`,
  }]));
  return {
    ...entries,
    './kinds': { types: './sdk/ProjectKinds.d.ts', import: './sdk/ProjectKinds.js' },
    './react/create': { types: './sdk/create.d.ts', import: './sdk/create.js' },
    './react/document': { types: './sdk/document.d.ts', import: './sdk/document.js' },
    './react/portal': { types: './sdk/portal.d.ts', import: './sdk/portal.js' },
    './react/preview': { types: './sdk/preview.d.ts', import: './sdk/preview.js' },
    './react': { types: './sdk/react.d.ts', import: './sdk/react.js' },
    './styles.css': './sdk/styles.css',
    './sandbox/*': './sandbox/*',
  };
}

/** Write the SDK's declarations into `outdir` and refuse a set a host cannot type-check. */
export function emitSdkTypes(root, outdir) {
  const entryPoints = ENTRY_POINTS;
  const projectKinds = join(root, 'packages/editor-kit/src/components/ProjectKinds.tsx');
  const portal = join(root, 'apps/editor/src/sdk/portal.ts');
  const preview = join(root, 'apps/editor/src/sdk/preview.tsx');
  const reactEntry = join(root, 'apps/editor/src/sdk/index.ts');
  const react = join(root, 'apps/editor/src/sdk/react.tsx');
  const create = join(root, 'apps/editor/src/sdk/create.tsx');
  const documentEntry = join(root, 'apps/editor/src/sdk/document.tsx');
  // the agent session's hook and types live beside the runtime (no import cycle): their declarations go to agent.d.ts
  const joined = [join(root, 'apps/editor/src/sdk/runtime.ts'), join(root, 'apps/editor/src/agentSession.ts')];
  const extra = [];
  // Emit only the HTTP contract's dependency tree, not the entire core barrel.
  const config = ts.readConfigFile(join(root, 'tsconfig.base.json'), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  // files reached through the workspace link count as a library and are not emitted: name them
  const blockFiles = readdirSync(join(root, 'packages/portal/src/blocks')).map(f => join(root, 'packages/portal/src/blocks', f));
  const program = ts.createProgram([...Object.values(entryPoints).map(file => join(root, file)), projectKinds, reactEntry, preview, portal, documentEntry, ...blockFiles], {
    ...options, noEmit: false, declaration: true, emitDeclarationOnly: true, outDir: outdir,
  });
  const written = [];
  const result = program.emit(undefined, (file, contents, _bom, _error, sources) => {
    const source = sources[0].fileName;
    const inPortal = source === portal || source.startsWith(join(root, 'packages/portal/src/blocks/'));
    if (joined.includes(source)) {
      const declarations = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest);
      const checker = program.getTypeChecker();
      const names = new Set(checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(reactEntry))).map(symbol => symbol.name));
      const printer = ts.createPrinter();
      for (const node of declarations.statements) if (!ts.isImportDeclaration(node) && names.has(node.name?.text)) extra.push(printer.printNode(ts.EmitHint.Unspecified, node, declarations));
      return;
    }
    if (!inPortal && source !== preview && source !== projectKinds && source !== react && source !== create && source !== documentEntry && !source.startsWith(join(root, 'packages/core/src/')) && source !== join(root, entryPoints.client)) return;
    // NodeNext requires extensions. The client shares the contract's ApiClient.
    // The SPA-only wrapper shares the implementation file, not the public entry.
    if (source === react || source === create) {
      const declarations = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest);
      const checker = program.getTypeChecker();
      const surface = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(reactEntry)));
      const names = new Set(surface.map(symbol => symbol.name));
      const keep = declarations.statements.filter(node => ts.isImportDeclaration(node)
        ? ['react', '@dc/core', ...(source === react ? ['./runtime'] : [])].includes(node.moduleSpecifier.text) : names.has(node.name?.text));
      contents = ts.createPrinter().printFile(ts.factory.updateSourceFile(declarations, keep));
      if (source === react) {
        contents += "export { DesignCreateProjectDialog, type DesignCreateProjectDialogProps } from './create';\n";
        contents = contents.replace(/(['"])\.\/runtime\1/g, "'./agent'");
        contents += "export { useAgentSession, type AgentSessionView, type AgentSlots, type ComposerConfig, type ComposerContext, type ComposerFeature, type ComposerSlot } from './agent';\nexport type { AgentSessionApi, DelegateEvent } from '@dc/core';\n";
      }
    }
    if (source === preview) contents = contents.replace("from '@dc/core'", "from './launcher'");
    const text = contents.replace(/(['"])@dc\/portal\/blocks\1/g, "'./portalIndex'").replace(/(['"])@dc\/core\/(kinds|launcher|contract)\1/g, "'./$2'").replace(/(['"])@dc\/core\1/g, "'./contract'")
      .replace(/(from |import\()(['"])(\.\/[^'"]+)\2/g, '$1$2$3.js$2');
    if (/['"]@dc\//.test(text)) throw new Error(`Private type in ${file}`);
    writeFileSync(join(outdir, basename(file)), text);
    written.push(join(outdir, basename(file)));
  });
  if (extra.length) {
    const path = join(outdir, 'agent.d.ts');
    writeFileSync(path, `import type { ComponentType, KeyboardEvent } from 'react';\nimport type { AgentDecision, AgentRequest, AgentSessionApi, Turn } from './contract.js';\n${extra.join('\n')}\n`);
    written.push(path);
  }
  if (result.diagnostics.length) throw new Error(result.diagnostics.map(d => d.messageText).join('\n'));
  checkSdkTypes(written);
}

/**
 * The rewrite above points every `@dc/core` import at `./contract.js`, so a name the contract
 * does not export only breaks when a host type-checks the installed package. Check the written
 * declarations against each other here, so `pnpm bundle` and the unit tests catch it. Packages
 * the host brings (react) are not installed beside them, so only links between our files count.
 */
function checkSdkTypes(files) {
  const program = ts.createProgram(files, {
    noEmit: true, strict: true, skipLibCheck: false, types: [], jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022,
  });
  const broken = ts.getPreEmitDiagnostics(program).filter(d => {
    if (!d.file || !files.includes(d.file.fileName)) return false;
    // no exported member / did you mean / cannot find a relative module (react is the host's)
    if (d.code === 2305 || d.code === 2724 || d.code === 2614) return true;
    return d.code === 2307 && /['"]\.\.?\//.test(ts.flattenDiagnosticMessageText(d.messageText, ''));
  });
  if (broken.length) {
    throw new Error(`The SDK's declarations do not type-check for a host:\n${broken.map(d =>
      `${basename(d.file.fileName)}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`).join('\n')}`);
  }
}
