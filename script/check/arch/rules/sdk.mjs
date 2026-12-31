import ts from 'typescript';

// The public entry files in scripts/sdk.mjs. Check names, including type exports,
// before packing: a successfully installed tarball can still expose private helpers.
export const SDK_SURFACE = {
  'apps/editor/src/sdk/create.tsx': ['DesignCreateProjectDialog', 'DesignCreateProjectDialogProps'],
  'apps/editor/src/sdk/document.tsx': ['DesignDocument', 'DesignDocumentProps'],
  'apps/editor/src/sdk/preview.tsx': ['ProjectPreview', 'ProjectPreviewProps', 'ProjectPreviewData', 'projectPreviewFromFiles', 'loadProjectPreview'],
  'apps/editor/src/sdk/portal.ts': ['ProjectList', 'ProjectTrash', 'NewProjectMenu', 'canCreateProject', 'createArchiveHelper', 'ArchiveError', 'ARCHIVE_NOTE_KEYS', 'ARCHIVE_ERROR_KEYS', 'ArchiveErrorKey',
    'previewCompleteness', 'isPreviewComplete', 'PORTAL_TOKENS', 'ProjectListProps', 'PortalChange', 'PortalExtraAction', 'PortalConfirmRequest', 'PortalProjectActions', 'ProjectTrashProps',
    'NewProjectMenuProps', 'ArchiveHelperOptions', 'ArchiveImportResult', 'PreviewCompleteness', 'PortalLook', 'PortalHostState', 'PortalTokens', 'PortalToken',
    'PortalError', 'PortalAction', 'PortalLabels', 'PortalLabelOverrides', 'PortalLocale',
    'ProjectToolbar', 'ProjectToolbarProps', 'ProjectToolbarView', 'ProjectToolbarTab', 'filterProjects', 'parseProjectSort', 'PROJECT_SORTS', 'ProjectQuery', 'ProjectSort'],
  'packages/editor-kit/src/components/ProjectKinds.tsx': ['PROJECT_KINDS', 'ProjectKind', 'getProjectKindInfo', 'ProjectKindIcon'],
  'apps/editor/src/sdk/index.ts': ['DesignCreateProjectDialog', 'DesignCreateProjectDialogProps', 'DesignProvider', 'DesignEditor', 'DesignHostAction', 'DesignProviderProps', 'DesignEditorProps', 'DesignContextReader', 'DesignTheme', 'DesignThemeMode',
    'useAgentSession', 'AgentSessionView', 'AgentSlots', 'AgentSessionApi', 'DelegateEvent',
    'ComposerConfig', 'ComposerContext', 'ComposerFeature', 'ComposerSlot'],
  'packages/api-client/src/client.ts': ['DesignClientOptions', 'DesignClient', 'createDesignClient'],
  'packages/core/src/contract.ts': ['API_ROUTES', 'projectRoute', 'ApiClient', 'ApiError', 'ApiAuth', 'Transport',
    'projectActions', 'backendSupports', 'BackendCapabilities', 'FileState', 'Health', 'ServerEvent', 'PngTask', 'PngWorker',
    'AgentSessionApi', 'DelegateEvent', 'AgentDecision', 'AgentRequest', 'Turn',
    'filterProjects', 'parseProjectSort', 'PROJECT_SORTS', 'ProjectQuery', 'ProjectSort'],
};

export function sdkPublic(_, fail) {
  const program = ts.createProgram(Object.keys(SDK_SURFACE), { noResolve: true, noLib: true, types: [] });
  const checker = program.getTypeChecker();
  for (const [file, names] of Object.entries(SDK_SURFACE)) {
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
