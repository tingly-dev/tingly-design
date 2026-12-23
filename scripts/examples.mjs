#!/usr/bin/env node
// Build the examples download a release attaches: tingly-design-examples-<version>.tar.gz + sha256.
//
// The bundle carries no sample projects (.design/packaging-examples.md). This archive is built from the
// projects tracked in `projects/`, so releases still offer working examples; a host or a person unpacks it
// and copies the projects they want into DC_PROJECTS themselves. The server never installs them.
//
// Usage: node scripts/examples.mjs [--out DIR] [--version VERSION]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const version = arg('--version', JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version);
const outDir = resolve(root, arg('--out', 'dist'));

/** Projects that are only for developing and testing this repository: kept in `projects/`, never published. */
const DEV_ONLY = new Set(['tingly-design-ui-canvas', 'tingly-design-architecture-canvas', 'tingly-design-harness-motion', 'tingly-design-motion-proposal-canvas', 'tingly-design-flat3d-motion', 'tingly-design-recipes-motion']);

/** The files git tracks under projects/: a local renders/ or an uncommitted fixture never reaches a release. */
const tracked = execFileSync('git', ['ls-files', '-z', '--', 'projects'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
  .filter((f) => !DEV_ONLY.has(f.split('/')[1]));

await mkdir(outDir, { recursive: true });
await mkdir(join(root, 'dist'), { recursive: true });
const stage = await mkdtemp(join(root, 'dist', '.examples-'));
try {
  for (const f of tracked) {
    const to = join(stage, 'examples', f.slice('projects/'.length));
    await mkdir(dirname(to), { recursive: true });
    await copyFile(join(root, f), to);
  }
  const name = `tingly-design-examples-${version}.tar.gz`;
  const outFile = join(outDir, name);
  await rm(outFile, { force: true });
  execFileSync('tar', ['-czf', outFile, '-C', stage, 'examples']);
  const hash = createHash('sha256').update(await readFile(outFile)).digest('hex');
  await writeFile(`${outFile}.sha256`, `${hash}  ${name}\n`, 'utf8');
  const projects = new Set(tracked.map((f) => f.split('/')[1]));
  console.log(`examples: ${outFile} (${projects.size} projects, ${tracked.length} files)`);
} finally {
  await rm(stage, { recursive: true, force: true });
}
