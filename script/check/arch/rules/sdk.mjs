import ts from 'typescript';

// The three public entry files in scripts/sdk.mjs. Check names, including type exports,
// before packing: a successfully installed tarball can still expose private helpers.
const surface = {
  'apps/editor/src/sdk/index.ts': ['DesignProvider', 'DesignEditor', 'DesignHostAction', 'DesignProviderProps', 'DesignEditorProps'],
  'packages/api-client/src/client.ts': ['DesignClientOptions', 'DesignClient', 'createDesignClient'],
  'packages/core/src/contract.ts': ['API_ROUTES', 'projectRoute', 'ApiClient', 'ApiError', 'ApiAuth', 'Transport',
    'backendSupports', 'BackendCapabilities', 'FileState', 'Health', 'ServerEvent'],
};

export function sdkPublic(_, fail) {
  const program = ts.createProgram(Object.keys(surface), { noResolve: true, noLib: true, types: [] });
  const checker = program.getTypeChecker();
  for (const [file, names] of Object.entries(surface)) {
    const source = program.getSourceFile(file);
    const symbol = source && checker.getSymbolAtLocation(source);
    if (!symbol) {
      fail('sdk-public', [file], 'missing SDK module');
      continue;
    }
    for (const node of source.statements) {
      if (ts.isExportDeclaration(node) && !node.exportClause) {
        fail('sdk-public', [file, node.moduleSpecifier.text], 'use explicit SDK exports');
      }
    }
    for (const item of checker.getExportsOfModule(symbol)) {
      if (!names.includes(item.name)) fail('sdk-public', [file, item.name], 'unexpected SDK export');
    }
  }
}
