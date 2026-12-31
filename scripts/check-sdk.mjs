// Run after pnpm bundle. The checkout supplies build tools and locked host peers, never SDK sources.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const cwd = mkdtempSync(join(tmpdir(), 'sdk-'));
const env = { ...process.env, DC_CONFIG: join(cwd, 'config.json'), DC_PROJECTS: join(cwd, 'projects'), npm_config_offline: 'true', NODE_PATH: '' };
function run(cmd, args, dir = cwd) {
  return execFileSync(cmd, args, { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}
try {
  // Mirror npm-publish.sh: the unscoped package differs only in its name.
  const bundle = join(cwd, 'bundle');
  cpSync(join(root, 'dist/tingly-design'), bundle, { recursive: true });
  const json = join(bundle, 'package.json');
  writeFileSync(json, JSON.stringify({ ...JSON.parse(readFileSync(json, 'utf8')), name: 'tingly-design' }));
  const [pack] = Object.values(JSON.parse(run('npm', ['pack', '--json', '--pack-destination', cwd], bundle)));
  if (process.argv[2]) cpSync(join(cwd, pack.filename), join(resolve(process.argv[2]), pack.filename));
  console.log(`packed ${pack.size} bytes, unpacked ${pack.unpackedSize} bytes`);
  writeFileSync(join(cwd, 'package.json'), '{"private":true,"type":"module"}');
  run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', `./${pack.filename}`]);
  const installed = join(cwd, 'node_modules', pack.name);
  const manifest = readFileSync(join(installed, 'package.json'), 'utf8');
  assert.doesNotMatch(manifest, /@dc\/|workspace:/);
  // Every value a .d.ts declares must exist in its .js: a bundler resolving a re-export to a module
  // without it drops the export silently (portal.js once lacked filterProjects).
  const { default: ts } = await import('typescript');
  const exportsMap = JSON.parse(manifest).exports;
  const entries = Object.entries(exportsMap).filter(([, v]) => v && typeof v === 'object' && v.types && v.import);
  assert(entries.length >= 8, 'SDK export map shrank');
  const program = ts.createProgram(entries.map(([, v]) => join(installed, v.types)), { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, skipLibCheck: true, noEmit: true, types: [] });
  const checker = program.getTypeChecker();
  for (const [name, v] of entries) {
    const source = program.getSourceFile(join(installed, v.types));
    const module = checker.getSymbolAtLocation(source);
    const declared = checker.getExportsOfModule(module).filter(sym => {
      const target = sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
      return target.flags & ts.SymbolFlags.Value;
    }).map(sym => sym.name);
    const built = await build({ entryPoints: [join(installed, v.import)], bundle: true, write: false, metafile: true, format: 'esm', packages: 'external', outdir: join(cwd, 'exports-check') });
    const present = new Set(Object.values(built.metafile.outputs).flatMap(o => o.exports));
    const missing = declared.filter(n => !present.has(n));
    assert.deepEqual(missing, [], `${name}: ${v.types} declares values ${v.import} does not export`);
  }
  console.log('declared values exported by', entries.length, 'SDK entries');
  const cli = join(cwd, 'node_modules/.bin/tingly-design');
  assert.match(run(cli, ['--help']), /tingly-design/);
  run(cli, ['new', 'slides', 'deck', '--global']);
  run(cli, ['check', 'projects/deck']);

  const { createDesignClient } = await import(pathToFileURL(join(installed, 'sdk/client.js')));
  const token = 'sdk-test';
  const server = spawn(process.execPath, [join(installed, 'server.mjs')], {
    cwd, env: { ...env, PORT: '0', DC_BASE_PATH: '/design', DC_API_TOKEN: token },
    stdio: ['ignore', 'pipe', 'inherit'], timeout: 30000,
  });
  try {
    let baseUrl;
    for await (const line of createInterface({ input: server.stdout })) {
      if (line.startsWith('TINGLY_DESIGN_READY ')) {
        const { port } = JSON.parse(line.slice('TINGLY_DESIGN_READY '.length));
        baseUrl = `http://127.0.0.1:${port}/design/`;
        break;
      }
    }
    assert(baseUrl, 'installed server did not start');
    await assert.rejects(createDesignClient({ baseUrl }).files('deck'), { status: 401 });
    const api = createDesignClient({ baseUrl, token });
    assert.equal(api.baseUrl + '/', baseUrl);
    assert(!api.rawUrl('deck', 'picture.png').includes(token));
    assert(!api.entryUrl('deck', 'picture.png').includes(token));
    const { files } = await api.files('deck');
    const before = files['deck.json'];
    const edit = { content: before.content + '\n', baseVersion: before.version, actor: 'human' };
    const saved = await api.put('deck', 'deck.json', edit);
    assert(saved.version);
    const current = (await api.files('deck')).files['deck.json'];
    assert.equal(current.content, edit.content);
    assert.deepEqual((await api.put('deck', 'deck.json', edit)).conflict, current);

    // Legacy Node: both downloads and the one-argument import survive packaging.
    for (const full of [true, false]) {
      const zip = await api.archive('deck', full);
      const imported = await api.importArchive(new File([zip], 'deck copy.zip'));
      assert.notEqual(imported.name, 'deck');
      assert.equal((await api.files(imported.name)).files['deck.json'].content, current.content);
    }
    const { projectActions } = await import(pathToFileURL(join(installed, 'sdk/contract.js')));
    const actions = projectActions(api, await api.health());
    const deck = actions.forProject((await api.projects()).find(p => p.name === 'deck'));
    await deck.rename('  Source  ');
    const copy = await deck.duplicate();
    assert.notEqual(copy.name, 'deck');
    const { id } = await deck.remove();
    assert((await actions.trash()).some(item => item.id === id));
    await api.createProject('deck', 'Replacement', 'slides');
    const restored = await actions.restore(id);
    assert.notEqual(restored.name, 'deck');
    const cards = await api.projects();
    assert(cards.some(p => p.name === copy.name));
    assert.equal(cards.find(p => p.name === restored.name)?.title, 'Source');
    await assert.rejects(actions.restore(id), { status: 404 });
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close');
      server.kill();
      await closed;
    }
  }

  writeFileSync(join(cwd, 'host.ts'), `
    import { createDesignClient } from '${pack.name}/client';
    import { backendSupports, projectActions, projectRoute, type ApiClient, type Health } from '${pack.name}/contract';
    const api: ApiClient = createDesignClient({ baseUrl: 'https://example.org/design/' });
    export async function read(project: string) {
      const health: Health = await api.health();
      const actions = projectActions(api, health);
      const row = actions.forProject((await api.projects())[0]);
      return [row.duplicate, backendSupports(health.backendCapabilities, 'write'), projectRoute(project).files, await api.files(project)];
    }
  `);
  run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--strict', '--module', 'NodeNext', '--target', 'ES2022', '--noEmit', 'host.ts']);
  const result = await build({ absWorkingDir: cwd, entryPoints: ['host.ts'], platform: 'browser', format: 'esm', bundle: true, minify: true, metafile: true, write: false });
  for (const file of Object.keys(result.metafile.inputs)) {
    assert(file === 'host.ts' || file.startsWith(`node_modules/${pack.name}/sdk/`), file);
  }
  console.log(`browser ${result.outputFiles[0].contents.length} bytes`);

  // Use only the host peer packages locked by the official editor, without linking
  // the installed consumer back to the workspace or contacting a registry.
  const editor = createRequire(join(root, 'apps/editor/package.json'));
  for (const [name, parent] of [['react'], ['react-dom'], ['@types/react'], ['@types/react-dom'],
    ['scheduler', 'react-dom'], ['csstype', '@types/react']]) {
    const from = parent ? createRequire(editor.resolve(`${parent}/package.json`)) : editor;
    cpSync(dirname(from.resolve(`${name}/package.json`)), join(cwd, 'node_modules', name), { recursive: true });
  }
  // Consume the same subpath a sidebar imports, without a document, CSS or an editor mount.
  writeFileSync(join(cwd, 'kinds.tsx'), `
    function check(ok: unknown) { if (!ok) throw new Error('kind assertion failed'); }
    import { renderToStaticMarkup } from 'react-dom/server';
    import { PROJECT_KINDS, ProjectKindIcon, getProjectKindInfo, type ProjectKind } from 'tingly-design/kinds';
    const kinds: readonly ProjectKind[] = PROJECT_KINDS;
    check(kinds.join() === 'design,slides,design-system,dashboard,docs,motion');
    const icons = ['canvas-easel', 'presentation', 'palette', 'chart-bar', 'file-text', 'movie'];
    for (const [i, kind] of kinds.entries()) {
      const en = getProjectKindInfo(kind);
      const zh = getProjectKindInfo(kind, {locale: 'zh-CN'});
      check(en.label && zh.label && en.label !== zh.label);
      check(en.description && zh.description && en.description !== zh.description);
      check(en.kind === kind);
      check(en.tone === zh.tone);
      const svg = renderToStaticMarkup(<ProjectKindIcon kind={kind} size={19} className="host" />);
      check(svg.includes(icons[i]) && svg.includes('host') && svg.includes('width="19"') && svg.includes('aria-hidden="true"'));
    }
    const custom = getProjectKindInfo('docs', {label: 'Custom', description: ''});
    check(custom.label === 'Custom');
    check(custom.description === '');
    check(getProjectKindInfo('docs').label !== 'Custom');
    const Icon = ({size}: {size: number}) => <i data-size={size}/>;
    check(renderToStaticMarkup(<ProjectKindIcon kind="docs" icon={Icon} />) === '<i data-size="16"></i>');
  `);
  const kinds = await build({ absWorkingDir: cwd, entryPoints: ['kinds.tsx'], bundle: true, format: 'esm',
    platform: 'node', jsx: 'automatic', external: ['react', 'react-dom'], metafile: true, outfile: 'kinds.mjs' });
  assert.deepEqual(Object.keys(kinds.metafile.inputs).sort(), ['kinds.tsx', 'node_modules/tingly-design/sdk/ProjectKinds.js']);
  run(process.execPath, ['kinds.mjs']);
  const host = createRequire(join(cwd, 'package.json'));
  for (const name of ['react', 'react-dom']) {
    assert.equal(createRequire(join(installed, 'sdk/react.js')).resolve(name), host.resolve(name));
  }
  for (const asset of ['runtime.js', 'dash.js', 'motion.js', 'executor.js', 'export.js', 'embed.html']) {
    assert(readFileSync(host.resolve(`tingly-design/sandbox/${asset}`)).length);
  }
  cpSync(join(root, 'apps/editor/test/preview-host.tsx'), join(cwd, 'cards.tsx'));
  const cards = await build({ absWorkingDir: cwd, entryPoints: ['cards.tsx'], platform: 'browser', format: 'esm',
    bundle: true, splitting: true, outdir: 'cards', minify: true, metafile: true, jsx: 'automatic' });
  for (const file of Object.keys(cards.metafile.inputs)) {
    assert(file === 'cards.tsx' || /^node_modules\/(react(-dom)?|scheduler)\//.test(file) ||
      /^node_modules\/tingly-design\/sdk\/preview(-[A-Z0-9]+)?\.js$/.test(file), file);
  }
  const initial = cards.metafile.outputs['cards/cards.js'];
  assert(initial.imports.some(edge => edge.kind === 'dynamic-import'));
  if (env.SDK_CARDS_OUT) cpSync(join(cwd, 'cards'), env.SDK_CARDS_OUT, { recursive: true });
  console.log('Independent card host built with lazy file parsing');

  // Portal blocks: typed, light (React is the only package beside them), and usable without styles.css.
  cpSync(join(root, 'apps/editor/test/portal-host.tsx'), join(cwd, 'portal-host.tsx'));
  writeFileSync(join(cwd, 'portal-ssr.tsx'), `
    function check(ok: unknown, what: string) { if (!ok) throw new Error(what); }
    import { renderToStaticMarkup } from 'react-dom/server';
    import { getProjectKindInfo, PROJECT_KINDS } from 'tingly-design/kinds';
    import { ProjectList, ProjectTrash, ProjectToolbar, NewProjectMenu, createArchiveHelper, isPreviewComplete, previewCompleteness, ARCHIVE_NOTE_KEYS, canCreateProject } from 'tingly-design/react/portal';

    const card = { name: '3f2a', title: '', kind: 'slides', updatedAt: null, count: 2, preview: { kind: 'slides' } } as never;
    const html = renderToStaticMarkup(<ProjectList projects={[card]} onOpen={() => {}} locale="ru" />);
    check(html.includes('Без названия') && !html.includes('3f2a</') && html.includes('data-project="3f2a"') && !html.includes('tdp-more'), 'list markup');
    check(!renderToStaticMarkup(<NewProjectMenu capabilities={undefined} onSelect={() => {}} />), 'no grants, no menu');
    check(renderToStaticMarkup(<NewProjectMenu capabilities={{ write: true, createProject: true }} locale="ru" onSelect={() => {}} />).includes('Новый холст'), 'ru menu');
    check(renderToStaticMarkup(<ProjectTrash items={[]} />).includes('The trash is empty.'), 'empty trash');
    check(renderToStaticMarkup(<ProjectToolbar tab="all" onTab={() => {}} counts={{ all: 1 }} query="" onQuery={() => {}} sort="recent" onSort={() => {}} view="list" onView={() => {}} />).includes('data-tab="slides"'), 'toolbar');
    check(!canCreateProject({ createProject: true }) && !isPreviewComplete(card) && previewCompleteness(card).missing[0] === 'cover', 'gates');
    check(ARCHIVE_NOTE_KEYS.includes('archiveFilesSkipped'), 'note keys');
    const noop = createArchiveHelper({} as never, { capabilities: { archive: true, importArchive: true, write: true, createProject: true } });
    check(noop.can.exportZip && !noop.can.exportFull && !noop.can.exportClaudeDesign && noop.can.import, 'archive gates');
    check(!createArchiveHelper({} as never, { capabilities: undefined }).can.exportZip, 'no grants, no archive');
    for (const kind of PROJECT_KINDS) check(getProjectKindInfo(kind, { locale: 'ru' }).label !== getProjectKindInfo(kind).label, 'ru kind ' + kind);
  `);
  run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--strict', '--module', 'NodeNext', '--target', 'ES2022', '--noEmit', '--jsx', 'react-jsx', 'portal-host.tsx', 'portal-ssr.tsx']);
  const portal = await build({ absWorkingDir: cwd, entryPoints: ['portal-host.tsx'], platform: 'browser', format: 'esm',
    bundle: true, splitting: true, outdir: 'portal', minify: true, metafile: true, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
  for (const file of Object.keys(portal.metafile.inputs)) {
    assert(file === 'portal-host.tsx' || /^node_modules\/(react(-dom)?|scheduler)\//.test(file) ||
      /^node_modules\/tingly-design\/sdk\/(portal(-[A-Za-z0-9_-]+)?|preview(-[A-Za-z0-9_-]+)?|client|contract|launcher|chunk-[A-Z0-9]+)\.js$/.test(file), file);
  }
  const ssr = await build({ absWorkingDir: cwd, entryPoints: ['portal-ssr.tsx'], bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react-dom'], metafile: true, outfile: 'portal-ssr.mjs' });
  assert(Object.keys(ssr.metafile.inputs).filter(f => f.includes('/tingly-design/sdk/')).every(f => /\/(portal(-[A-Za-z0-9_-]+)?|ProjectKinds)\.js$/.test(f)));
  run(process.execPath, ['portal-ssr.mjs']);
  console.log('portal blocks', readFileSync(join(installed, 'sdk/portal.js')).length, 'bytes, no editor chunk');
  if (env.SDK_PORTAL_PY) {
    const portalServer = spawn(process.execPath, [join(installed, 'server.mjs')], {
      cwd, env: { ...env, PORT: '0', DC_BASE_PATH: '/design', DC_API_TOKEN: '' }, stdio: ['ignore', 'pipe', 'inherit'], timeout: 120000,
    });
    try {
      let base;
      for await (const line of createInterface({ input: portalServer.stdout })) {
        if (line.startsWith('TINGLY_DESIGN_READY ')) { base = `http://127.0.0.1:${JSON.parse(line.slice(20)).port}/design`; break; }
      }
      console.log(run('python3', ['-I', join(root, 'apps/editor/test/portal_host.py'), base, join(cwd, 'portal'), join(root, 'packages/core/test/fixtures/pptx-smoke/supported.pptx')]));
    } finally {
      const closed = once(portalServer, 'close');
      portalServer.kill();
      await closed;
    }
  }
  writeFileSync(join(cwd, 'editor.tsx'), `
    import { createRoot } from 'react-dom/client';
    import { createDesignClient } from 'tingly-design/client';
    import { DesignProvider, DesignEditor, useAgentSession, type AgentSessionApi, type AgentSlots, type ComposerFeature, type DesignCreateProjectDialogProps } from 'tingly-design/react';
    import 'tingly-design/styles.css';
    const client = createDesignClient({ baseUrl: '/design' });
    // a host's own agent session and slots type-check (not mounted here: the server's agent stays)
    export function HostChat() { const view = useAgentSession(); return <p>{view.turns.length} {view.pending[0]?.tool}</p>; }
    const slots: AgentSlots = { RunCard: null, Transcript: HostChat, RequestCard: ({ request, respond }) => <button onClick={() => void respond({ allow: true, scope: 'run' })}>{request.tool}</button> };
    const model: ComposerFeature = { id: 'host.model', slot: 'options', when: (c) => !c.disabled, Component: ({ ctx }) => <button onClick={ctx.focus}>{ctx.kind}</button>,
      onKeyDown: (e, ctx) => { if (e.key !== 'ArrowUp' || ctx.text) return false; ctx.setText('again'); return true; } };
    const session: AgentSessionApi | undefined = (globalThis as { hostSession?: AgentSessionApi }).hostSession;
    const props: DesignCreateProjectDialogProps = {client, initialKind:'motion', onCancel(){}, onCreated(name){ name.toUpperCase() }};
    const health = client.health;
    client.health = () => {
      document.documentElement.dataset.sdkReady = 'yes';
      return health();
    };
    createRoot(document.body).render(<DesignProvider client={client} assetBase="/design" agent={session ? { session, slots, composer: { features: [model], omit: ['design.dock'] } } : undefined}>
      <DesignEditor project="deck" />
    </DesignProvider>);
  `);
  run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--strict', '--module', 'NodeNext', '--target', 'ES2022', '--noEmit', '--jsx', 'react-jsx', 'editor.tsx', 'kinds.tsx', 'cards.tsx']);
  const { metafile } = await build({ absWorkingDir: cwd, entryPoints: ['editor.tsx'], platform: 'browser', format: 'esm',
    bundle: true, splitting: true, outdir: 'dist', minify: true, metafile: true, write: false, loader: { '.woff2': 'file' } });
  assert(metafile.outputs['dist/editor.css'].bytes);
  // styles.css names its fonts as files beside it (sdk/fonts/), not base64: the host's bundler copies them.
  const css = readFileSync(join(installed, 'sdk/styles.css'), 'utf8');
  assert(!css.includes('data:font/'), 'styles.css inlines a font');
  const faces = [...css.matchAll(/url\(\.\/(fonts\/[^)]+\.woff2)\)/g)].map(m => m[1]);
  assert(faces.length >= 20, `styles.css names ${faces.length} font files`);
  for (const face of faces) assert(existsSync(join(installed, 'sdk', face)), `missing ${face}`);
  const copied = Object.keys(metafile.outputs).filter(file => file.endsWith('.woff2'));
  assert.equal(copied.length, new Set(faces).size, `the host build copied ${copied.length} of ${faces.length} fonts`);
  console.log('styles.css', css.length, 'bytes,', faces.length, 'font files');
  const imports = Object.values(metafile.inputs).flatMap(input => input.imports);
  for (const kind of ['Canvas', 'Slides', 'Ds', 'Dash', 'Docs', 'Motion']) {
    const edges = imports.filter(edge => edge.path.startsWith(`node_modules/tingly-design/sdk/${kind}App-`));
    assert(edges.some(edge => edge.kind === 'dynamic-import'), `${kind} should be lazy`);
  }
  // Build an unrelated consumer that imports only creation, not the editor entry.
  writeFileSync(join(cwd, 'create.tsx'), `
    import { StrictMode } from 'react';
    import { createRoot } from 'react-dom/client';
    import { createDesignClient } from 'tingly-design/client';
    import { DesignCreateProjectDialog } from 'tingly-design/react/create';
    import 'tingly-design/styles.css';
    const client = createDesignClient({baseUrl:'/design'});
    const root = createRoot(document.querySelector('#slot')!);
    function done(name: string) { document.body.dataset.done = name; root.render(null); }
    Object.assign(window, { show: (props: object) => {
      delete document.body.dataset.done;
      root.render(<StrictMode><DesignCreateProjectDialog client={client} onCancel={() => done('cancel')}
        onCreated={done} {...props} /></StrictMode>);
    }});
  `);
  run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--strict', '--module', 'NodeNext', '--target', 'ES2022', '--noEmit', '--jsx', 'react-jsx', 'create.tsx']);
  const creation = await build({ absWorkingDir: cwd, entryPoints: ['create.tsx'], platform: 'browser', format: 'esm',
    jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, bundle: true, outdir: 'dist', minify: true, metafile: true, loader: { '.woff2': 'file' } });
  const loaded = Object.keys(creation.metafile.inputs).filter(file => file.includes('/tingly-design/sdk/'));
  assert(!loaded.some(file => /\/(react|\w+App-[^/]+)\.js$/.test(file)), loaded.join(', '));
  console.log('creation consumer', creation.metafile.outputs['dist/create.js'].bytes, loaded);
  // A host that owns one Markdown value (tingly-design/react/document): no editor, Portal, client or backend.
  cpSync(join(root, 'apps/editor/test/document-host.tsx'), join(cwd, 'document-host.tsx'));
  run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--strict', '--module', 'NodeNext', '--target', 'ES2022', '--noEmit', '--jsx', 'react-jsx', 'document-host.tsx']);
  const documentBuild = await build({ absWorkingDir: cwd, entryPoints: ['document-host.tsx'], platform: 'browser', format: 'esm',
    jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, bundle: true, splitting: true, outdir: 'docdist', minify: true, metafile: true, write: false, loader: { '.woff2': 'file' } });
  const documentLoaded = Object.keys(documentBuild.metafile.inputs).filter(file => file.includes('/tingly-design/sdk/'));
  assert(documentLoaded.some(file => /\/document\.js$/.test(file)), documentLoaded.join(', '));
  assert(!documentLoaded.some(file => /\/(react|create|portal|client|\w+App-[^/]+)\.js$/.test(file)), documentLoaded.join(', '));
  console.log('document consumer', documentBuild.metafile.outputs['docdist/document-host.js'].bytes, 'bytes at start,', documentBuild.outputFiles.filter(f => f.path.endsWith('.js')).reduce((n, f) => n + f.contents.length, 0), 'with every lazy part (diagrams, formulas)');
  if (env.SDK_CHROME) {
    writeFileSync(join(cwd, 'document.html'), `<script>window.onerror = msg => document.title = msg</script>
      <div id="root"></div><script type="module" src="/document-host.tsx"></script>`);
    const vite = await import(pathToFileURL(editor.resolve('vite')));
    await vite.build({ root: cwd, configFile: false, logLevel: 'error', build: { outDir: 'docpreview', rollupOptions: { input: join(cwd, 'document.html') } } });
    const preview = await vite.preview({ root: cwd, configFile: false, build: { outDir: 'docpreview' }, preview: { port: 0, host: '127.0.0.1' } });
    try {
      for (const [query, editable] of [['', 'true'], ['?readonly', 'false']]) {
        const chrome = spawn(env.SDK_CHROME, ['--headless', '--disable-gpu', '--dump-dom', '--virtual-time-budget=4000',
          new URL('document.html' + query, preview.resolvedUrls.local[0]).href], { cwd, timeout: 30000 });
        let html = '';
        chrome.stdout.on('data', chunk => { html += chunk; });
        chrome.stderr.pipe(process.stderr);
        const [code] = await once(chrome, 'close');
        assert.equal(code, 0);
        assert(/<h1[^>]*>Hello from the host<\/h1>/.test(html), html.slice(0, 600));
        assert(html.includes(`contenteditable="${editable}"`), `contenteditable ${editable}`);
        assert(html.includes('src="data:image/svg+xml'), 'the host resolved the relative picture');
        // the host's own <output> echoes the whole value before the page; the page itself has no front matter
        assert(!html.slice(html.indexOf('docbody')).includes('title: Host'), 'front matter stays out of the page');
      }
      console.log('document host drawn in Chrome, editable and read-only');
    } finally {
      await preview.close();
    }
  }
  // one server or several (a td-server and the bundle's server.mjs), separated like PATH
  for (const server of (env.SDK_CREATE_SERVER ?? '').split(delimiter).filter(Boolean)) {
    console.log(run('python3', ['-I', join(root, 'apps/editor/test/create_dialog.py'), server === 'node' ? join(installed, 'server.mjs') : resolve(server)]));
  }
  if (env.SDK_CHROME) {
    writeFileSync(join(cwd, 'index.html'), `<script>window.onerror = msg => document.title = msg</script>
      <script type="module" src="/editor.tsx"></script><body></body>`);
    const vite = await import(pathToFileURL(editor.resolve('vite')));
    await vite.build({ root: cwd, configFile: false, logLevel: 'error', build: { outDir: 'preview' } });
    const preview = await vite.preview({ root: cwd, configFile: false, build: { outDir: 'preview' }, preview: { port: 0, host: '127.0.0.1' } });
    try {
      const chrome = spawn(env.SDK_CHROME, ['--headless', '--disable-gpu', '--dump-dom',
        '--virtual-time-budget=2500', preview.resolvedUrls.local[0]], { cwd, timeout: 30000 });
      let html = '';
      chrome.stdout.on('data', chunk => { html += chunk; });
      chrome.stderr.pipe(process.stderr);
      const [code] = await once(chrome, 'close');
      assert.equal(code, 0);
      assert(html.includes('data-sdk-ready'), html.slice(0, 450));
    } finally {
      await preview.close();
    }
  }
  console.log('React host compiled with six lazy kinds, shared React, CSS and sandbox assets');
} finally {
  // SDK_PORTAL_OUT=<dir> keeps the portal host's bundle, for pointing portal_host.py at another backend (the Go server)
  if (env.SDK_PORTAL_OUT && existsSync(join(cwd, 'portal'))) cpSync(join(cwd, 'portal'), resolve(env.SDK_PORTAL_OUT), { recursive: true });
  rmSync(cwd, { recursive: true, force: true });
}
