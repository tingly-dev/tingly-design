#!/usr/bin/env node
// Copy the Tingly Box UI pieces @dc/ui uses, unchanged, into this package.
//
//   node packages/ui/scripts/sync-tingly-box.mjs ../tingly-box
//
// The copy keeps Tingly Box's own directory layout and adds one header line naming the source
// and its commit. Never edit a copied file here: edit it in Tingly Box and run this again.
// See packages/ui/README.md.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const box = resolve(process.argv[2] ?? process.env.TINGLY_BOX_DIR ?? '../tingly-box');
const src = join(box, 'frontend/packages/ui/src');
const here = resolve(import.meta.dirname, '..');
const out = join(here, 'src');

let commit = 'unknown';
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: box, encoding: 'utf8' }).trim();
} catch {
  // not a git checkout: the copy is still fine
}

/** Every .ts/.tsx under `dir`, tests left out. */
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return walk(path);
    return e.name.endsWith('.ts') || e.name.endsWith('.tsx') ? (e.name.includes('.test.') ? [] : [path]) : [];
  });

// The theme (palettes, tokens, component overrides) and the primitives the session view uses.
const PACKAGE_FILES = [
  ...walk(join(src, 'theme')),
  join(src, 'icons/index.tsx'),
  join(src, 'icons/tablerMui.tsx'),
  join(src, 'icons/ApiStyleMarks.tsx'),
  join(src, 'hooks/useCopyFeedback.ts'),
  join(src, 'utils/clipboard.ts'),
  join(src, 'components/inputs/CopyIconButton.tsx'),
];
// A fold row shared by every Projects surface, so the conversation's outline is the same.
const PROJECT_FILES = [{ from: join(box, 'frontend/packages/projects/src/components/common/Disclosure.tsx'), to: 'components/Disclosure.tsx' }];

const header = (path) =>
  `// Ported from tingly-box ${path} @ ${commit}. Synced by packages/ui/scripts/sync-tingly-box.mjs; edit it in Tingly Box and run that again.\n`;

/** A file from outside @tingly/ui names it by package (`@tingly/ui/theme/radius`); here that is a relative path. */
const localImports = (code, dest) =>
  code.replace(/(['"])@tingly\/ui\/([^'"]+)\1/g, (_, q, path) => {
    let rel = relative(dirname(dest), join(out, path)).replaceAll('\\', '/');
    if (!rel.startsWith('.')) rel = './' + rel;
    return q + rel + q;
  });

// What the last sync copied, so a file Tingly Box moved or removed does not stay behind.
const before = (() => {
  try { return JSON.parse(readFileSync(join(here, 'SOURCE.json'), 'utf8')).files ?? []; } catch { return []; }
})();
const destOf = new Map();

const files = [];
for (const file of PACKAGE_FILES) {
  const rel = relative(src, file);
  const dest = join(out, rel);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, header(`frontend/packages/ui/src/${rel.replaceAll('\\', '/')}`) + readFileSync(file, 'utf8'));
  files.push(`frontend/packages/ui/src/${rel.replaceAll('\\', '/')}`);
  destOf.set(files.at(-1), dest);
}
for (const { from, to } of PROJECT_FILES) {
  const dest = join(out, to);
  mkdirSync(dirname(dest), { recursive: true });
  const source = (() => {
    try { return relative(box, from).replaceAll('\\', '/'); } catch { return from; }
  })();
  writeFileSync(dest, header(source) + localImports(readFileSync(from, 'utf8'), dest));
  files.push(source);
  destOf.set(source, dest);
}
// A package file that is no longer copied (moved or deleted in Tingly Box) is removed here too.
const kept = new Set(destOf.values());
for (const old of before) {
  const m = /^frontend\/packages\/ui\/src\/(.+)$/.exec(old);
  const dest = m && join(out, m[1]);
  if (dest && !kept.has(dest) && existsSync(dest)) {
    rmSync(dest);
    console.log(`removed ${m[1]} (no longer in tingly-box)`);
  }
}
writeFileSync(join(here, 'SOURCE.json'), JSON.stringify({ repo: 'tingly-dev/tingly-box', commit, files: files.sort() }, null, 2) + '\n');
console.log(`copied ${files.length} files from tingly-box ${commit} into packages/ui/src`);
