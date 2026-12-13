// Run after pnpm bundle. Only the compiler and bundler come from the checkout.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
  console.log(`packed ${pack.size} bytes, unpacked ${pack.unpackedSize} bytes`);
  writeFileSync(join(cwd, 'package.json'), '{"private":true,"type":"module"}');
  run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', `./${pack.filename}`]);
  const installed = join(cwd, 'node_modules', pack.name);
  const manifest = readFileSync(join(installed, 'package.json'), 'utf8');
  assert.doesNotMatch(manifest, /@dc\/|workspace:/);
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
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close');
      server.kill();
      await closed;
    }
  }

  writeFileSync(join(cwd, 'host.ts'), `
    import { createDesignClient } from '${pack.name}/client';
    import { backendSupports, projectRoute, type ApiClient, type Health } from '${pack.name}/contract';
    const api: ApiClient = createDesignClient({ baseUrl: 'https://example.org/design/' });
    export async function read(project: string) {
      const health: Health = await api.health();
      return [backendSupports(health.backendCapabilities, 'write'), projectRoute(project).files, await api.files(project)];
    }
  `);
  run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--strict', '--module', 'NodeNext', '--target', 'ES2022', '--noEmit', 'host.ts']);
  const result = await build({ absWorkingDir: cwd, entryPoints: ['host.ts'], platform: 'browser', format: 'esm', bundle: true, minify: true, metafile: true, write: false });
  for (const file of Object.keys(result.metafile.inputs)) {
    assert(file === 'host.ts' || file.startsWith(`node_modules/${pack.name}/sdk/`), file);
  }
  console.log(`browser ${result.outputFiles[0].contents.length} bytes`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
