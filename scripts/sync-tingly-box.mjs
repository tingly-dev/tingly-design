#!/usr/bin/env node
// Copy Tingly Box's UI workspace packages into this workspace under their own names: each entry of
// PACKAGES is one package of tingly-box's frontend/packages/ and the folder it lands in here.
//
//   node scripts/sync-tingly-box.mjs ../tingly-box            # that checkout's working tree
//   node scripts/sync-tingly-box.mjs ../tingly-box origin/main  # a commit of it, the checkout untouched
//
// A package's whole src/ is copied (tests left out) as Tingly Box wrote it, imports included, with
// one header line naming the source file and its commit. Its package.json takes Tingly Box's name,
// description, exports, types and sideEffects; its dependencies stay ours, so the versions match
// the rest of this workspace. SOURCE.json records the commit and the files, and a file Tingly Box
// removed is removed here. Never edit a copied file here: edit it in Tingly Box and run this again.
// See .design/design-ui.md.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const box = resolve(process.argv[2] ?? process.env.TINGLY_BOX_DIR ?? '../tingly-box');
const ref = process.argv[3];
const root = resolve(import.meta.dirname, '..');

/** The Tingly Box packages copied: `name` under frontend/packages/, `to` the folder here. */
const PACKAGES = [
  // @tingly/ui: the theme (palettes, tokens, component overrides), icons and page primitives
  { name: 'ui', to: 'packages/tingly-ui' },
  // @tingly/composer: the message box Projects writes in; Design's request bar is a shell around it
  { name: 'composer', to: 'packages/tingly-composer' },
  // @tingly/transcript: the session record Projects draws; Design's conversation column renders it
  { name: 'transcript', to: 'packages/tingly-transcript' },
];

const git = (...args) => execFileSync('git', ['-C', box, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });

let commit = 'unknown';
try {
  commit = git('rev-parse', '--short', ref ?? 'HEAD').trim();
} catch {
  if (ref) throw new Error(`${ref} is not a commit of ${box}`);
  // not a git checkout: the copy is still fine
}

/** Tingly Box's files under `dir` (relative to the repository), from the commit or the working tree. */
const list = (dir) => {
  if (ref) return git('ls-tree', '-r', '--name-only', ref, '--', dir).split('\n').filter(Boolean);
  const walk = (d) =>
    readdirSync(join(box, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  return walk(dir);
};
const read = (path) => (ref ? git('show', `${ref}:${path}`) : readFileSync(join(box, path), 'utf8'));

const isSource = (path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path);
const header = (path) =>
  `// Ported from tingly-box ${path} @ ${commit}. Synced by scripts/sync-tingly-box.mjs; edit it in Tingly Box and run that again.\n`;

/** The fields of Tingly Box's package.json this copy takes; everything else in ours stays. */
const MANIFEST_FIELDS = ['name', 'description', 'exports', 'types', 'sideEffects'];

let total = 0;
for (const pkg of PACKAGES) {
  const from = `frontend/packages/${pkg.name}`;
  const here = join(root, pkg.to);
  const sources = list(`${from}/src`).filter(isSource).sort();
  if (!sources.length) throw new Error(`${from}/src has no sources in ${box}${ref ? ` at ${ref}` : ''}`);
  const placeOf = (source) => join(here, source.slice(from.length + 1));

  const manifestPath = join(here, 'package.json');
  const theirs = JSON.parse(read(`${from}/package.json`));
  if (!existsSync(manifestPath)) throw new Error(`${pkg.to}/package.json is missing: write it (private, with our dependencies) first`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const field of MANIFEST_FIELDS) {
    if (field in theirs) manifest[field] = theirs[field];
    else delete manifest[field];
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  const sourcePath = join(here, 'SOURCE.json');
  const before = existsSync(sourcePath) ? JSON.parse(readFileSync(sourcePath, 'utf8')).files ?? [] : [];
  for (const source of sources) {
    const dest = placeOf(source);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, header(source) + read(source));
  }
  const now = new Set(sources);
  for (const old of before) {
    const dest = placeOf(old);
    if (now.has(old) || !existsSync(dest)) continue;
    rmSync(dest);
    console.log(`removed ${relative(root, dest)} (no longer in tingly-box)`);
  }
  writeFileSync(sourcePath, JSON.stringify({ repo: 'tingly-dev/tingly-box', commit, package: from, files: sources }, null, 2) + '\n');
  console.log(`${theirs.name}: ${sources.length} files into ${pkg.to}`);
  total += sources.length;
}
console.log(`copied ${total} files from tingly-box ${commit}`);
