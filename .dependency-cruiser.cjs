/**
 * Which package may import which (docs/en/architecture.md): the arrows only go one way.
 *   export, i18n      import no other package
 *   core              imports no other package
 *   export, i18n      import no other package
 *   api-client        core, export
 *   editor-kit        core, i18n, import, ui
 *   portal            core, editor-kit, i18n
 *   import            core, i18n
 *   sandbox           core, export
 *   server            core, export, i18n
 *   editor            core, export, i18n, import, ui, api-client, editor-kit, portal
 *   ui                no other package (MUI, emotion, Tabler only)
 * Nothing imports sandbox: it is used as its built IIFEs. Tests are not checked.
 * `pnpm depcheck` runs it; CI fails on a new arrow or a new cycle (see .design/import-cycles.md).
 */
const sources = ['apps/editor', 'apps/server', 'packages/core', 'packages/export', 'packages/i18n', 'packages/import', 'packages/sandbox', 'packages/ui', 'packages/api-client', 'packages/editor-kit', 'packages/portal'];
const allowed = {
  'apps/editor': ['packages/core', 'packages/export', 'packages/i18n', 'packages/import', 'packages/ui', 'packages/api-client', 'packages/editor-kit', 'packages/portal'],
  'apps/server': ['packages/core', 'packages/export', 'packages/i18n'],
  'packages/core': [],
  'packages/export': [],
  'packages/i18n': [],
  'packages/import': ['packages/core', 'packages/i18n'],
  'packages/sandbox': ['packages/core', 'packages/export'],
  'packages/ui': [],
  'packages/api-client': ['packages/core', 'packages/export'],
  'packages/editor-kit': ['packages/core', 'packages/i18n', 'packages/import', 'packages/ui'],
  'packages/portal': ['packages/core', 'packages/editor-kit', 'packages/i18n'],
};

module.exports = {
  forbidden: [
    ...sources.map((from) => ({
      name: `${from.replace('/', '-')}-imports`,
      severity: 'error',
      comment: `${from} may import only: ${allowed[from].join(', ') || 'no other package'}`,
      from: { path: `^${from}/` },
      // a package that is not declared does not resolve (pnpm), so its `@dc/…` name is matched too
      to: {
        path: `^((${sources.filter((s) => s !== from && !allowed[from].includes(s)).join('|')})/|@dc/(${sources
          .filter((s) => s !== from && !allowed[from].includes(s) && s.startsWith('packages/'))
          .map((s) => s.slice('packages/'.length))
          .join('|') || '-'})(/|$))`,
      },
    })),
    // Imports must stay one-way: a cycle is an error and the count is 0 (see .design/import-cycles.md).
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    exclude: { path: ['/node_modules/', '/dist/', '/test/', '\\.test\\.ts$'] },
  },
};
