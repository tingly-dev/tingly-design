import ts from 'typescript';
import { writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { build } from 'esbuild';

/** Separate browser graph: never use the CLI build's platform, banner or externals. */
export async function buildSdk(root, outdir) {
  const entryPoints = { client: 'packages/api-client/src/client.ts', contract: 'packages/core/src/contract.ts' };
  const { metafile } = await build({
    absWorkingDir: root, entryPoints, outdir, bundle: true, platform: 'browser', format: 'esm',
    target: 'es2022', splitting: true, metafile: true, minify: true,
    alias: { '@dc/core': './packages/core/src/apiContract.ts' },
  });
  for (const file of Object.keys(metafile.inputs)) {
    if (!file.startsWith('packages/')) throw new Error(`Unexpected SDK input: ${file}`);
  }

  // Emit only the HTTP contract's dependency tree, not the entire core barrel.
  const config = ts.readConfigFile(join(root, 'tsconfig.base.json'), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  const program = ts.createProgram(Object.values(entryPoints).map(file => join(root, file)), {
    ...options, noEmit: false, declaration: true, emitDeclarationOnly: true, outDir: outdir,
  });
  const result = program.emit(undefined, (file, contents, _bom, _error, sources) => {
    const source = sources[0].fileName;
    if (!source.startsWith(join(root, 'packages/core/src/')) && source !== join(root, entryPoints.client)) return;
    // NodeNext requires extensions. The client shares the contract's ApiClient.
    const text = contents.replaceAll("'@dc/core'", "'./contract'")
      .replace(/(from |import\()(['"])(\.\/[^'"]+)\2/g, '$1$2$3.js$2');
    if (/['"]@dc\//.test(text)) throw new Error(`Private type in ${file}`);
    writeFileSync(join(outdir, basename(file)), text);
  });
  if (result.diagnostics.length) throw new Error(result.diagnostics.map(d => d.messageText).join('\n'));
  return Object.fromEntries(Object.keys(entryPoints).map(name => [`./${name}`, {
    types: `./sdk/${name}.d.ts`, import: `./sdk/${name}.js`,
  }]));
}
