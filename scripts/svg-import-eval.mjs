#!/usr/bin/env node
// SVG import corpus: import each fixture through `dc-import svg`, then report
// time, generated elements, fallbacks, rasterised pictures and the pixel
// difference against the original. The number is what the importer is judged
// by, so it is measured, not claimed.
//
//   node scripts/svg-import-eval.mjs              # all fixtures, with --check
//   node scripts/svg-import-eval.mjs --no-check   # skip Chrome/pixel diff
//   node scripts/svg-import-eval.mjs icon clip    # only these fixtures
//
// Needs `pnpm build` (the sandbox runtime the check renders through) for the
// pixel column; without it the import columns still run.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const REPO = resolve(new URL('..', import.meta.url).pathname);
const FIXTURES = join(REPO, 'packages/import/test/fixtures/svg');
const SMALL = ['icon', 'illustration', 'gradients', 'clip', 'mask', 'filter', 'pattern', 'figma'];

/** The large draft: a ~1 MB drawing with more than a thousand nodes. */
function largeSvg() {
  const w = 1200, h = 900;
  let body = '';
  for (let i = 0; i < 1400; i++) {
    const x = (i % 70) * 17, y = Math.floor(i / 70) * 36;
    const d = Array.from({ length: 40 }, (_, k) => `${k ? 'L' : 'M'}${(x + k * 4).toFixed(1)} ${(y + Math.sin(k / 3 + i) * 8).toFixed(1)}`).join(' ');
    body += `<path d="${d}" fill="none" stroke="#${(0x204060 + i * 37).toString(16).slice(-6)}" stroke-width="1.5"/>\n`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#0b1020"/>\n${body}</svg>\n`;
}

/** A large block CSS cannot hold (120 shapes under a turbulence filter): drawn as one picture. */
function rasterSvg() {
  let body = '';
  for (let i = 0; i < 120; i++) body += `<rect x="${(i % 20) * 12}" y="${Math.floor(i / 20) * 20}" width="12" height="20" fill="#${(0x102040 + i * 911).toString(16).slice(-6)}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><defs><filter id="t"><feTurbulence baseFrequency="0.9"/></filter></defs><g filter="url(#t)">${body}</g></svg>`;
}

function run(cmd, args) {
  const started = Date.now();
  const out = execFileSync(cmd, args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { ms: Date.now() - started, out };
}

function main() {
  const argv = process.argv.slice(2);
  const check = !argv.includes('--no-check');
  const only = argv.filter((a) => !a.startsWith('--'));
  const work = mkdtempSync(join(tmpdir(), 'dc-svg-eval-'));
  const projects = join(work, 'projects');
  mkdirSync(projects, { recursive: true });
  const large = join(work, 'large.svg');
  writeFileSync(large, largeSvg());
  const raster = join(work, 'raster.svg');
  writeFileSync(raster, rasterSvg());

  const rows = [];
  for (const [i, name] of SMALL.entries()) {
    if (only.length && !only.includes(name)) continue;
    const file = join(FIXTURES, `${name}.svg`);
    if (!existsSync(file)) continue;
    rows.push(measure(name, file, i, work, projects, check));
  }
  if ((!only.length || only.includes('raster')) && existsSync(raster)) rows.push(measure('raster', raster, SMALL.length, work, projects, check));
  if ((!only.length || only.includes('large')) && existsSync(large)) rows.push(measure('large', large, SMALL.length + 1, work, projects, check));

  const header = '| fixture | file | import ms | elements | vectors | fallbacks | rasterised | pixel diff |';
  console.log(header);
  console.log('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of rows) console.log(`| ${r.name} | ${(r.bytes / 1024).toFixed(0)} KB | ${r.ms} | ${r.elements} | ${r.vectors} | ${r.fallbacks} | ${r.rasterized} | ${r.pixel} |`);
  console.log(`\nfixtures and diff pictures: ${work}`);
}

function measure(name, file, i, work, projects, check) {
  const project = `eval-${name}`;
  const json = join(work, `${name}.json`);
  const args = ['packages/import/bin/dc-import.mjs', 'svg', file, '--name', project, '--projects', projects, '--force', '--json', json];
  if (check) args.push('--check', '--out', join(work, 'diff', name));
  let ms = 0;
  try {
    ms = run(process.execPath, args).ms;
  } catch (e) {
    return { name, bytes: 0, ms: 0, elements: 0, vectors: 0, fallbacks: 0, rasterized: 0, pixel: 'failed' };
  }
  const report = JSON.parse(readFileSync(json, 'utf8'));
  const svg = report.svg ?? {};
  const fallbacks = Object.values(svg.unsupported ?? {}).reduce((a, b) => a + b, 0);
  let pixel = '—';
  if (check && report.check?.length) {
    let px = 0, total = 0;
    for (const c of report.check) {
      const board = report.boards.find((b) => b.file === c.file);
      if (!board) continue;
      px += c.mismatch * board.w * board.h;
      total += board.w * board.h;
    }
    pixel = total ? `${(100 * px / total).toFixed(2)}%` : '—';
  }
  return {
    name,
    bytes: readFileSync(file).length,
    ms,
    elements: report.boards.reduce((a, b) => a + (b.elements ?? 0), 0),
    vectors: svg.vectors ?? 0,
    fallbacks,
    rasterized: svg.rasterized ?? 0,
    pixel,
    _i: i,
  };
}

main();
