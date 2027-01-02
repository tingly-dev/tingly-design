#!/usr/bin/env node
// Build the folder a host ships and runs: dist/tingly-design/
//
//   cli.mjs              the `tingly-design` command with every dependency bundled in (the package's bin)
//   server.mjs           what a host runs, `node server.mjs`: the same as `tingly-design serve`
//   tingly-design.json   name, version, protocol, entry and the Node it needs
//   editor/  sandbox/    the standalone page (a shell over sdk/spa.js) and the artboard runtime
//   sdk/                 the one editor build: the React SDK and the standalone page's script
//   scripts/  .claude/   what Claude Code reads and runs when work is handed to it
//   package.json         the npm package @tingly-dev/tingly-design; README, LICENSE and NOTICE (when the repo has them),
//                        THIRD_PARTY_LICENSES (the notices of every dependency bundled in) beside it
//
// No sample projects: they are a separate download (`scripts/examples.mjs` builds the release asset);
// a host or person copies them into a projects folder. See .design/packaging-examples.md.
//
// Usage: pnpm bundle [--with-score-bank]   (builds the editor and sandbox first). See docs/en/embedding.md.
// The score sound bank is left out unless --with-score-bank (or DC_BUNDLE_SCORE_BANK=1) is given (.design/optional-features.md).
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildSdk } from './sdk.mjs';
import * as esbuild from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'dist', 'tingly-design');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const protocol = Number(/export const PROTOCOL = (\d+);/.exec(readFileSync(join(root, 'apps/server/src/layout.ts'), 'utf8'))?.[1]);
if (!protocol) throw new Error('PROTOCOL not found in apps/server/src/layout.ts');

if (!process.argv.includes('--no-build')) execFileSync('pnpm', ['build'], { cwd: root, stdio: 'inherit' });
for (const need of ['apps/editor/dist/index.html', 'apps/editor/dist/sdk/spa.js', 'packages/sandbox/dist/runtime.js']) {
  if (!existsSync(join(root, need))) throw new Error(`${need} is missing: run pnpm build first`);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await esbuild.build({
  entryPoints: [join(root, 'apps/server/src/cli.ts')],
  outfile: join(out, 'cli.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  legalComments: 'none',
  // minified, with function and class names kept so a server stack trace still names where it came from
  minify: true,
  keepNames: true,
  // CommonJS dependencies call require(); give the ES module one
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __dcRequire } from 'node:module'; const require = __dcRequire(import.meta.url);" },
  // chokidar's optional macOS watcher is native; it falls back without it
  external: ['fsevents'],
  logLevel: 'warning',
});

// one copy of the server: a host's `node server.mjs` is `tingly-design serve`, configured by the environment
writeFileSync(
  join(out, 'server.mjs'),
  `// The entry a host runs, configured by the environment (docs/en/embedding.md): the same as \`tingly-design serve\`.\n` +
    `process.argv.splice(2, process.argv.length, 'serve');\nawait import('./cli.mjs');\n`,
);
chmodSync(join(out, 'cli.mjs'), 0o755);

const copy = (from, to, filter) => cpSync(join(root, from), join(out, to), { recursive: true, filter });
// apps/editor/dist/sdk/ is the editor's one build; it becomes sdk/ (buildSdk below), never a second copy in editor/
copy('apps/editor/dist', 'editor', (src) => !/[/\\]apps[/\\]editor[/\\]dist[/\\]sdk([/\\]|$)/.test(src));
copy('packages/sandbox/dist', 'sandbox');
// issue-resolve is a maintainer workflow, not a format reference a host's Claude Code needs
copy('.claude/skills', '.claude/skills', (src) => !/[/\\]issue-resolve([/\\]|$)/.test(src));
copy('scripts/dash-query.mjs', 'scripts/dash-query.mjs');
// The sound bank soundtrack scores are drawn with (packages/score-bank, a private workspace package) is most of the
// package's size and serves a feature in trial, so it stays out by default; --with-score-bank puts it in assets/,
// where the server finds it (apps/server/src/scoreBank.ts). MIT; its licence travels with it.
const withScoreBank = process.argv.includes('--with-score-bank') || process.env.DC_BUNDLE_SCORE_BANK === '1';
if (withScoreBank) {
  copy('packages/score-bank/score-bank.sf3', 'assets/score-bank.sf3');
  copy('packages/score-bank/score-piano.sf3', 'assets/score-piano.sf3');
  copy('packages/score-bank/LICENSE.md', 'assets/score-bank.LICENSE.md');
}
copy('scripts/image-gen.mjs', 'scripts/image-gen.mjs');
copy('scripts/new-project.mjs', 'scripts/new-project.mjs');

writeFileSync(
  join(out, 'tingly-design.json'),
  JSON.stringify({ name: 'tingly-design', version: pkg.version, protocol, entry: 'server.mjs', node: pkg.engines?.node ?? '>=20.11' }, null, 2) + '\n',
);
// The folder is the npm package and the GitHub release asset as it stands (see .design/release.md).
// type: module so `node server.mjs` reads it as an ES module whatever folder it lands in.
writeFileSync(
  join(out, 'package.json'),
  JSON.stringify(
    {
      name: '@tingly-dev/tingly-design',
      version: pkg.version,
      description: pkg.description,
      license: pkg.license,
      type: 'module',
      // `td` is the short alias for the same file; npx still picks the bin named like the package
      peerDependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
      peerDependenciesMeta: { react: { optional: true }, 'react-dom': { optional: true } },
      exports: await buildSdk(root, join(out, 'sdk')),
      bin: { 'tingly-design': 'cli.mjs', td: 'cli.mjs' },
      engines: pkg.engines,
      repository: pkg.repository,
      homepage: pkg.homepage,
      bugs: pkg.bugs,
      keywords: pkg.keywords,
    },
    null,
    2,
  ) + '\n',
);
for (const f of ['LICENSE', 'NOTICE']) if (existsSync(join(root, f))) copy(f, f);
writeFileSync(
  join(out, 'README.md'),
  `# Tingly Design ${pkg.version}\n\n` +
    `Canvases, slides, design systems, dashboards, docs and motion pieces as plain files, with an editor.\n\n` +
    `\`\`\`\nnpx tingly-design            # open the editor\nnpx tingly-design --help     # new, list, check, export …\n\nnpm i -g tingly-design       # or install once: tingly-design and the short td are the same command\ntd new slides pitch\n\`\`\`\n\n` +
    `Browser ESM: import { createDesignClient } from 'tingly-design/client'; use createDesignClient({ baseUrl: 'https://example.org/design/' }) before /api. HTTP routes and types: tingly-design/contract.\n\n` +
    `The command is described in [the command line guide](${pkg.homepage}/blob/main/docs/en/cli.md). ` +
    `A host such as Tingly Box runs \`node server.mjs\`; launch variables, the ready line and the host messages are in [Embedding](${pkg.homepage}/blob/main/docs/en/embedding.md).\n`,
);
writeFileSync(join(out, 'THIRD_PARTY_LICENSES.txt'), thirdPartyNotices());

/** The license text of every production dependency, since server.mjs, editor/ and sandbox/ bundle their code in. */
function thirdPartyNotices() {
  const byLicense = JSON.parse(execFileSync('pnpm', ['licenses', 'list', '--prod', '--json'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }));
  const deps = Object.values(byLicense).flat().sort((a, b) => a.name.localeCompare(b.name));
  const parts = deps.map((d) => {
    const dir = d.paths[0];
    const file = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'license', 'license.md', 'LICENSE-MIT'].find((f) => existsSync(join(dir, f)));
    const text = file ? readFileSync(join(dir, file), 'utf8').trim() : `License: ${d.license}`;
    return `${d.name} ${d.versions.join(', ')} (${d.license})\n\n${text}`;
  });
  return `Tingly Design bundles code from the packages below.\n\n${parts.join('\n\n' + '-'.repeat(72) + '\n\n')}\n`;
}

// The bundle is only what a host runs. Sample projects are a separate download and the repository's
// development projects never ship, so a stray copy or a new dot-folder fails here rather than in a release.
const ALLOWED = new Set(['cli.mjs', 'server.mjs', 'tingly-design.json', 'package.json', 'README.md', 'LICENSE', 'NOTICE', 'THIRD_PARTY_LICENSES.txt', 'editor', 'sandbox', 'sdk', 'scripts', 'assets', '.claude']);
const stray = readdirSync(out).filter((n) => !ALLOWED.has(n));
if (stray.length) throw new Error(`the bundle carries files it should not: ${stray.join(', ')}`);

console.log(`bundled tingly-design ${pkg.version} (protocol ${protocol}) into ${out}${withScoreBank ? ', with the score sound bank' : ''}`);
