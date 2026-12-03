#!/usr/bin/env node
/**
 * Deterministic large projects for the performance suite (`e2e/perf.py`): a doc with 40 tabs, a
 * deck with 80 slides and a canvas with 300 artboards and sticky notes. Run it by hand to look at
 * them, or let the perf suite build them into `e2e/out/perf/projects` (git-ignored):
 *
 *   node scripts/make-perf-projects.mjs [dir] [--force] [--slides=N] [--tabs=N] [--boards=N] [--notes=N]
 *
 * The same seed always makes the same bytes, so a baseline and a later run measure the same files.
 * Nothing here is a sample to ship: it is only the weight a big project puts on the editor.
 */
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(HERE);

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--') && a.includes('=')).map((a) => [a.slice(2).split('=')[0], Number(a.split('=')[1])]));
const positional = args.filter((a) => !a.startsWith('--'));
const DIR = resolve(positional[0] ?? process.env.DC_PERF_PROJECTS ?? join(REPO, 'e2e', 'out', 'perf', 'projects'));
const FORCE = args.includes('--force');
const TABS = flags.tabs ?? 40;
const SLIDES = flags.slides ?? 80;
const BOARDS = flags.boards ?? 60;
const NOTES = flags.notes ?? 240;
const PHOTOS = flags.photos ?? 10;

// ---------------------------------------------------------------- deterministic content

/** mulberry32: a small seeded PRNG, so every run writes the same files. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, list) => list[Math.floor(r() * list.length) % list.length];
const int = (r, a, b) => a + Math.floor(r() * (b - a + 1));

const WORDS = ('gateway routing provider model agent request response token budget team key usage latency cache stream ' +
  'design canvas slide deck doc tab motion scene frame render export import project folder version history journal ' +
  'layout theme token colour type stack editor panel layer board note shape picture font family radius shadow grid ' +
  'flex gap hover focus keyboard shortcut review remark pointer build release bundle client server bridge protocol')
  .split(' ');

function sentence(r, n = 14) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(pick(r, WORDS));
  const s = out.join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1) + '.';
}

function paragraph(r, sentences = 4) {
  return Array.from({ length: sentences }, () => sentence(r, int(r, 9, 22))).join(' ');
}

function title(r, i) {
  const a = pick(r, WORDS);
  const b = pick(r, WORDS);
  return `${a.charAt(0).toUpperCase()}${a.slice(1)} ${b} ${i}`;
}

// ---------------------------------------------------------------- docs

function docTab(r, i) {
  const heads = int(r, 5, 9);
  const parts = [`# ${title(r, i)}\n`, `${paragraph(r, 3)}\n`];
  for (let h = 0; h < heads; h++) {
    parts.push(`## ${title(r, h)}\n`);
    parts.push(`${paragraph(r, int(r, 2, 4))}\n`);
    if (r() < 0.55) {
      parts.push(['- ' + sentence(r, 7), '- ' + sentence(r, 8), '- ' + sentence(r, 9)].join('\n') + '\n');
    }
    if (r() < 0.4) {
      const cols = ['Name', 'Kind', 'Owner', 'State'];
      const rows = Array.from({ length: int(r, 3, 5) }, (_, k) => `| ${pick(r, WORDS)}-${k} | ${pick(r, WORDS)} | ${pick(r, ['Ada', 'Lin', 'Mo', 'Rui'])} | ${pick(r, ['open', 'done', 'blocked'])} |`);
      parts.push(`| ${cols.join(' | ')} |\n|${cols.map(() => '---').join('|')}|\n${rows.join('\n')}\n`);
    }
    if (r() < 0.35) {
      parts.push('```ts\n' + Array.from({ length: int(r, 4, 9) }, (_, k) => `const ${pick(r, WORDS)}${k} = ${pick(r, WORDS)}(${int(r, 1, 99)});`).join('\n') + '\n```\n');
    }
    if (r() < 0.25) parts.push(`> ${sentence(r, 12)}\n`);
    if (r() < 0.3) parts.push(`![${pick(r, WORDS)} chart](../uploads/photo-${int(r, 1, 2)}.png "${sentence(r, 5)}")\n`);
  }
  return parts.join('\n');
}

// ---------------------------------------------------------------- slides

const FILLS = ['display:flex;flex-direction:column;gap:28px', 'display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:18px', 'display:flex;align-items:center;gap:18px'];
const CARD = 'background:#FFFFFF;border:1px solid #E5E5E0;border-radius:14px;padding:26px 30px;display:flex;flex-direction:column;gap:10px';

function slideSource(r, id, i) {
  const cols = int(r, 1, 3);
  const blocks = [];
  for (let c = 0; c < cols; c++) {
    const cards = int(r, 2, 4);
    const inner = [];
    for (let k = 0; k < cards; k++) {
      inner.push(`<div style="${CARD}"><p style="font-size:24px;font-weight:600;line-height:1.3;color:#16181D">${title(r, k)}</p><p style="font-size:19px;line-height:1.5;color:#4A4F5A">${sentence(r, 12)} ${sentence(r, 10)}</p></div>`);
    }
    blocks.push(`<div style="display:flex;flex-direction:column;gap:16px">${inner.join('')}</div>`);
  }
  const bullets = Array.from({ length: int(r, 3, 6) }, () => `<li style="font-size:20px;line-height:1.5;color:#4A4F5A">${sentence(r, 10)}</li>`).join('');
  return `<section id="${id}" data-transition="fade" style="background:#F7F7F4;color:#16181D;font-family:'Inter', Arial, sans-serif;padding:108px 120px 130px;${pick(r, FILLS)}">
<p style="font-size:20px;font-weight:600;line-height:1.4;letter-spacing:3px;color:#2563EB;width:760px">SECTION ${i + 1} · ${pick(r, WORDS).toUpperCase()}</p>
<h2 style="font-family:'Instrument Serif', Georgia, serif;font-size:68px;font-weight:400;line-height:1.06;letter-spacing:-1px;color:#16181D;width:1040px">${title(r, i)}</h2>
<p style="font-size:26px;line-height:1.55;color:#4A4F5A;width:980px">${paragraph(r, 2)}</p>
<div style="display:grid;grid-template-columns:repeat(${cols}, minmax(0, 1fr));gap:20px;width:1600px">${blocks.join('')}</div>
<ul style="display:flex;flex-direction:column;gap:8px;margin:0;padding-left:26px;width:1000px">${bullets}</ul>
</section>
`;
}

// ---------------------------------------------------------------- canvas

function boardSource(r, titleText, i) {
  const cards = Array.from({ length: int(r, 6, 10) }, (_, k) => `<div style="${CARD}"><p style="font-size:15px;font-weight:600">${title(r, k)}</p><p style="font-size:13px;line-height:1.55;color:#4A4F5A">${sentence(r, 12)}</p></div>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${titleText.replace(/</g, '&lt;')}</title>
</head>
<body>
<x-dc>
<helmet>
<style>
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap");
body{margin:0;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:#16181d;-webkit-font-smoothing:antialiased}
</style>
</helmet>
<div style="width:1200px;height:760px;box-sizing:border-box;display:flex;flex-direction:column;gap:22px;padding:36px 40px;background:#F7F7F4;overflow:hidden">
<div style="display:flex;align-items:baseline;gap:14px"><h1 style="margin:0;font-size:30px;font-weight:700">${titleText.replace(/</g, '&lt;')}</h1><span style="font-size:13px;color:#696E79">Artboard ${i + 1}</span></div>
<p style="margin:0;font-size:15px;line-height:1.6;color:#4A4F5A;max-width:900px">${paragraph(r, 2)}</p>
<img src="uploads/photo-${int(r, 1, PHOTOS)}.png" alt="reference" style="width:420px;height:180px;object-fit:cover;border-radius:12px;border:1px solid #E5E5E0">
<div style="display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:16px">${cards}</div>
</div>
</x-dc>
</body>
</html>
`;
}

function notes(r) {
  const out = {};
  for (let i = 0; i < NOTES; i++) {
    const kind = r() < 0.7 ? undefined : pick(r, ['rect', 'oval', 'line', 'arrow']);
    const id = `n${i + 1}`;
    const x = 80 + (i % 20) * 260;
    const y = 2600 + Math.floor(i / 20) * 220;
    if (kind === 'line' || kind === 'arrow') {
      out[id] = { kind, x, y, x2: x + int(r, 120, 220), y2: y + int(r, -80, 80), css: { stroke: '#1d1d1b', 'stroke-width': '2' } };
    } else if (kind) {
      out[id] = { kind, x, y, w: int(r, 120, 220), h: int(r, 80, 140), css: { background: '#d8e4fc', 'border-radius': '6px' } };
    } else {
      out[id] = { x, y, w: 240, text: `${title(r, i)}\n${sentence(r, 10)}`, size: 14, fill: pick(r, ['gray', 'red', 'orange', 'green', 'teal', 'blue', 'purple', 'pink']) };
    }
  }
  return out;
}

// ---------------------------------------------------------------- photos

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(CRC(body));
  return Buffer.concat([len, body, crc]);
}

/** A 960×640 PNG of soft gradients and blocks: recognisable as a picture, and big enough to weigh like a photo. */
function photoPng(r, seed) {
  const W = 960;
  const H = 640;
  const rows = Buffer.alloc((W * 3 + 1) * H);
  const hues = [0, 1, 2].map(() => int(r, 40, 220));
  const blocks = Array.from({ length: 14 }, () => [int(r, 0, W), int(r, 0, H), int(r, 60, 260), int(r, 60, 220), [int(r, 0, 255), int(r, 0, 255), int(r, 0, 255)]]);
  for (let y = 0; y < H; y++) {
    const o = y * (W * 3 + 1);
    rows[o] = 0;
    for (let x = 0; x < W; x++) {
      const wave = Math.sin((x + seed * 31) / (48 + (seed % 5) * 9)) * Math.cos((y + seed * 17) / (36 + (seed % 7) * 7));
      let rgb = [0, 1, 2].map((c) => Math.max(0, Math.min(255, hues[c] + wave * 60 + Math.sin(x / 37 + c) * 24 + Math.cos(y / 29 + c) * 18)));
      for (const [bx, by, bw, bh, col] of blocks) if (x >= bx && x < bx + bw && y >= by && y < by + bh) rgb = rgb.map((v, c) => (v * 3 + col[c]) / 4);
      const p = o + 1 + x * 3;
      rows[p] = rgb[0] | 0;
      rows[p + 1] = rgb[1] | 0;
      rows[p + 2] = rgb[2] | 0;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- write it

async function writeAll(dir, files) {
  let bytes = 0;
  await Promise.all(
    Object.entries(files).map(async ([rel, content]) => {
      const abs = join(dir, rel);
      await mkdir(dirname(abs), { recursive: true });
      const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
      await writeFile(abs, buf);
      bytes += buf.length;
    }),
  );
  return bytes;
}

async function main() {
  if (existsSync(DIR)) {
    if (!FORCE) throw new Error(`${DIR} already exists; pass --force to write it again`);
    for (const e of await readdir(DIR)) if (e.startsWith('perf-')) await rm(join(DIR, e), { recursive: true, force: true });
  }
  await mkdir(DIR, { recursive: true });
  const r = rng(20261203);

  // docs: 40 tabs, every fifth one a subtab of the tab before it
  const docTabs = Array.from({ length: TABS }, (_, i) => ({ id: `tab-${String(i + 1).padStart(2, '0')}`, title: title(r, i + 1), ...(i > 0 && i % 7 === 3 ? { parent: `tab-${String(i).padStart(2, '0')}` } : {}) }));
  const docFiles = {
    'perf-docs/doc.json': JSON.stringify({ title: 'Performance Handbook (40 tabs)', tabs: docTabs, settings: { headingFont: 'sans', bodyFont: 'sans', width: 'standard', lang: 'en' } }, null, 2) + '\n',
    'perf-docs/comments.json': JSON.stringify({ threads: [] }, null, 2) + '\n',
  };
  for (const t of docTabs) docFiles[`perf-docs/tabs/${t.id}.md`] = docTab(r, t.id.slice(-2));

  // slides: 80 slides in 8 sections, one photo every tenth slide
  const slideIds = Array.from({ length: SLIDES }, (_, i) => `slide-${String(i + 1).padStart(2, '0')}`);
  const sections = {};
  for (let s = 0; s * 10 < SLIDES; s++) sections[`s${s + 1}`] = { description: title(r, s + 1), start: slideIds[s * 10] };
  const deckFiles = {
    'perf-slides/deck.json': JSON.stringify({ v: 4, lists: 'css', title: 'Performance Deck (80 slides)', cover: slideIds[0], order: slideIds, sections, faces: { inter: { family: 'Inter', href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap' } }, designSystems: [] }, null, 2) + '\n',
  };
  slideIds.forEach((id, i) => (deckFiles[`perf-slides/slides/${id}.html`] = slideSource(r, id, i)));

  // canvas: 60 artboards in a grid, 240 notes below them
  const boardIds = Array.from({ length: BOARDS }, (_, i) => `Board-${String(i + 1).padStart(2, '0')}`);
  const boards = {};
  const order = [];
  boardIds.forEach((id, i) => {
    const file = `${id}.dc.html`;
    boards[file] = { x: (i % 6) * 1280, y: Math.floor(i / 6) * 840, w: 1200, h: 760, title: title(r, i + 1) };
    order.push(file);
  });
  const canvasFiles = {
    'perf-canvas/canvas.json': JSON.stringify({ v: 3, title: 'Performance Canvas (300 items)', launch: { view: 'canvas' }, pages: [], boards, order, notes: notes(r), designSystems: [] }, null, 2) + '\n',
  };
  boardIds.forEach((id, i) => (canvasFiles[`perf-canvas/${id}.dc.html`] = boardSource(r, boards[`${id}.dc.html`].title, i)));

  // the pictures both the deck's docs and the canvas point at (one folder each: a project reads only its own uploads)
  const photos = Array.from({ length: PHOTOS }, (_, i) => photoPng(r, i + 1));
  docFiles['perf-docs/uploads/photo-1.png'] = photos[0];
  docFiles['perf-docs/uploads/photo-2.png'] = photos[1];
  canvasFiles[`perf-canvas/uploads/photo-${PHOTOS}.png`] = photos[PHOTOS - 1];
  for (let i = 0; i < PHOTOS; i++) canvasFiles[`perf-canvas/uploads/photo-${i + 1}.png`] = photos[i];

  const [docBytes, deckBytes, canvasBytes] = await Promise.all([writeAll(DIR, docFiles), writeAll(DIR, deckFiles), writeAll(DIR, canvasFiles)]);
  const per = async (p) => {
    let b = 0;
    let n = 0;
    const walk = async (d) => {
      for (const e of await readdir(d, { withFileTypes: true })) {
        const q = join(d, e.name);
        if (e.isDirectory()) await walk(q);
        else {
          b += (await stat(q)).size;
          n++;
        }
      }
    };
    await walk(join(DIR, p));
    return { files: n, bytes: b };
  };
  const report = {
    dir: DIR,
    docs: { tabs: TABS, ...(await per('perf-docs')) },
    slides: { slides: SLIDES, ...(await per('perf-slides')) },
    canvas: { boards: BOARDS, notes: NOTES, ...(await per('perf-canvas')) },
    totalBytes: docBytes + deckBytes + canvasBytes,
  };
  console.log(JSON.stringify(report, null, 2));
}

main().catch((e) => {
  console.error(`make-perf-projects: ${e.message}`);
  process.exit(1);
});
