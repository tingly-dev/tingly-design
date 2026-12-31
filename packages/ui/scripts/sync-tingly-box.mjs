#!/usr/bin/env node
// Copy the Tingly Box UI pieces @dc/ui uses, unchanged, into this package: @tingly/ui's theme
// and primitives, one Projects fold row, and the whole composer core (@tingly/composer).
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

// Where each Tingly Box source lands under src/. @tingly/ui keeps its own layout; the composer
// core goes under composer/ as a whole, so a file Tingly Box adds there comes along by itself.
const UI = 'frontend/packages/ui/src/';
const COMPOSER = 'frontend/packages/composer/src/';
const SINGLES = { 'frontend/packages/projects/src/components/common/Disclosure.tsx': 'components/Disclosure.tsx' };
const destOf = (source) =>
  source.startsWith(UI) ? source.slice(UI.length) : source.startsWith(COMPOSER) ? `composer/${source.slice(COMPOSER.length)}` : SINGLES[source];

// The theme (palettes, tokens, component overrides), the primitives the session view uses,
// and the composer with the input history it reads.
const sources = [
  ...walk(join(src, 'theme')),
  join(src, 'icons/index.tsx'),
  join(src, 'icons/tablerMui.tsx'),
  join(src, 'icons/ApiStyleMarks.tsx'),
  join(src, 'hooks/useCopyFeedback.ts'),
  join(src, 'hooks/useInputHistory.ts'),
  join(src, 'utils/clipboard.ts'),
  join(src, 'components/inputs/CopyIconButton.tsx'),
  // a fold row shared by every Projects surface, so the conversation's outline is the same
  ...Object.keys(SINGLES).map((s) => join(box, s)),
  // the message box Projects writes in; Design's request bar is a shell around it
  ...walk(join(box, COMPOSER)),
].map((file) => relative(box, file).replaceAll('\\', '/'));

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

for (const source of sources) {
  const dest = join(out, destOf(source));
  mkdirSync(dirname(dest), { recursive: true });
  const code = readFileSync(join(box, source), 'utf8');
  writeFileSync(dest, header(source) + (source.startsWith(UI) ? code : localImports(code, dest)));
}
// A file that is no longer copied (moved or deleted in Tingly Box) is removed here too.
const now = new Set(sources);
for (const old of before) {
  const rel = destOf(old);
  if (now.has(old) || !rel || !existsSync(join(out, rel))) continue;
  rmSync(join(out, rel));
  console.log(`removed ${rel} (no longer in tingly-box)`);
}
writeFileSync(join(here, 'SOURCE.json'), JSON.stringify({ repo: 'tingly-dev/tingly-box', commit, files: sources.sort() }, null, 2) + '\n');
console.log(`copied ${sources.length} files from tingly-box ${commit} into packages/ui/src`);
