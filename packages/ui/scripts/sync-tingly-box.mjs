#!/usr/bin/env node
// Copy the Tingly Box UI packages @dc/ui uses, unchanged, into this package. Each entry of
// PACKAGES is one Tingly Box workspace package: where its source is, where it lands under src/,
// and which of its files to take (a package taken whole brings a file Tingly Box adds by itself).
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

/**
 * The Tingly Box packages this one copies. `dir` is the package's src/ in Tingly Box, `to` its
 * place under our src/ ('' keeps the layout at the root), `files` the paths under `dir` to take
 * (every .ts/.tsx but tests when left out). Add a package as one more entry.
 */
const PACKAGES = [
  {
    // @tingly/ui: the theme (palettes, tokens, component overrides) and the primitives we use
    dir: 'frontend/packages/ui/src',
    to: '',
    files: [
      'theme/',
      'icons/index.tsx',
      'icons/tablerMui.tsx',
      'icons/ApiStyleMarks.tsx',
      'hooks/useCopyFeedback.ts',
      'hooks/useInputHistory.ts',
      'utils/clipboard.ts',
      'components/inputs/CopyIconButton.tsx',
      'components/inputs/MenuChoiceItem.tsx',
      'components/feedback/ControlTooltip.tsx',
      'components/feedback/Tag.tsx',
      'components/navigation/Disclosure.tsx',
      'hooks/usePhoneShell.ts',
    ],
  },
  // @tingly/composer: the message box Projects writes in; Design's request bar is a shell around it
  { dir: 'frontend/packages/composer/src', to: 'composer' },
  // @tingly/transcript: the session record Projects draws; Design's chat column renders it
  { dir: 'frontend/packages/transcript/src', to: 'transcript' },
];

/** The package a Tingly Box path belongs to, and where it lands here. */
const placeOf = (source) => {
  const pkg = PACKAGES.find((p) => source.startsWith(p.dir + '/'));
  return pkg && join(out, pkg.to, source.slice(pkg.dir.length + 1));
};

const sources = PACKAGES.flatMap((pkg) => {
  const root = join(box, pkg.dir);
  const picked = pkg.files ? pkg.files.flatMap((f) => (f.endsWith('/') ? walk(join(root, f)) : [join(root, f)])) : walk(root);
  return picked.map((file) => relative(box, file).replaceAll('\\', '/'));
});

const header = (path) =>
  `// Ported from tingly-box ${path} @ ${commit}. Synced by packages/ui/scripts/sync-tingly-box.mjs; edit it in Tingly Box and run that again.\n`;

/** Where `@tingly/<name>/<sub>` points, by that package's own `exports` map (`./x/*` patterns too). */
const exportsOf = (name) => JSON.parse(readFileSync(join(box, `frontend/packages/${name}/package.json`), 'utf8')).exports ?? {};
const resolveExport = (name, sub) => {
  const map = exportsOf(name);
  const key = sub ? `./${sub}` : '.';
  if (typeof map[key] === 'string') return map[key];
  for (const [pattern, target] of Object.entries(map)) {
    const star = pattern.indexOf('*');
    if (star < 0 || typeof target !== 'string') continue;
    const [pre, post] = [pattern.slice(0, star), pattern.slice(star + 1)];
    if (key.startsWith(pre) && key.endsWith(post) && key.length >= pre.length + post.length) return target.replace('*', key.slice(pre.length, key.length - post.length));
  }
  throw new Error(`@tingly/${name}${sub ? '/' + sub : ''} is not in that package's exports`);
};

/** A package names another by its name (`@tingly/ui/theme/radius`); here that is a relative path to our copy. */
const localImports = (code, dest) =>
  code.replace(/(['"])@tingly\/([a-z-]+)(?:\/([^'"]*))?\1/g, (whole, q, name, sub = '') => {
    const pkg = PACKAGES.find((p) => p.dir === `frontend/packages/${name}/src`);
    if (!pkg) throw new Error(`${whole} names a package this script does not copy; add it to PACKAGES`);
    const target = resolveExport(name, sub).replace(/^\.\/src\//, '');
    let rel = relative(dirname(dest), join(out, pkg.to, target)).replaceAll('\\', '/').replace(/\.tsx?$/, '').replace(/\/index$/, '');
    if (!rel.startsWith('.')) rel = './' + rel;
    return q + rel + q;
  });

// What the last sync copied, so a file Tingly Box moved or removed does not stay behind.
const before = (() => {
  try { return JSON.parse(readFileSync(join(here, 'SOURCE.json'), 'utf8')).files ?? []; } catch { return []; }
})();

for (const source of sources) {
  const dest = placeOf(source);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, header(source) + localImports(readFileSync(join(box, source), 'utf8'), dest));
}
const now = new Set(sources);
for (const old of before) {
  const dest = placeOf(old);
  if (now.has(old) || !dest || !existsSync(dest)) continue;
  rmSync(dest);
  console.log(`removed ${relative(out, dest)} (no longer in tingly-box)`);
}
writeFileSync(join(here, 'SOURCE.json'), JSON.stringify({ repo: 'tingly-dev/tingly-box', commit, files: sources.sort() }, null, 2) + '\n');
console.log(`copied ${sources.length} files from tingly-box ${commit} into packages/ui/src`);
