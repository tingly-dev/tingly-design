// Prototype: scene (motion words, time = scroll) -> one self-contained HTML.
// node proto/build.mjs   → scenes/page.html (source) and out/long-page.html (the page)
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PPS = 200; // px of scroll per second of "time"
const W = 1440, H = 7200;
const s = (px) => `${px / PPS}s`; // scroll px → motion seconds
const els = [];
const el = (id, css, attrs = '', inner = '', tag = 'div') =>
  els.push(`<${tag} id="${id}" ${attrs} style="position:absolute;${css}">${inner}</${tag}>`);
const C = { ink: '#16181d', mute: '#5b6275', acc: '#2f6fed', soft: '#eef1f7' };

// ── chapter 1 · hero (0–1000) ────────────────────────────────────────────
els.push(`<div id="c-hero" data-chapter="Hero" style="position:absolute;left:0;top:0;width:${W}px;height:1000px"></div>`);
el('orb1', `left:120px;top:140px;width:520px;height:520px;border-radius:260px;background:#c7d7fb;filter:blur(8px)`, `data-depth="0.35" data-keys="opacity: 1@3.5s 0@5.5s"`);
el('orb2', `left:960px;top:420px;width:360px;height:360px;border-radius:180px;background:#d6e3ff;filter:blur(8px)`, `data-depth="0.55" data-keys="opacity: 1@3.5s 0@5.5s"`);
el('orb3', `left:1180px;top:90px;width:180px;height:180px;border-radius:90px;background:#a6c0f7`, `data-depth="1.4" data-keys="opacity: 1@3s 0@4.5s"`);
el('hero-k', `left:0;top:300px;width:${W}px;text-align:center;font-size:22px;letter-spacing:6px;color:${C.acc};font-weight:700`, `data-auto data-in="fade 600ms @0.2s"`, 'TINGLY DESIGN');
el('hero-h', `left:0;top:350px;width:${W}px;text-align:center;font-size:120px;line-height:1.02;font-weight:800;letter-spacing:-4px;margin:0`, `data-auto data-in="rise 900ms @0.4s snappy"`, 'One long page.<br>No pages.', 'h1');
el('hero-p', `left:0;top:640px;width:${W}px;text-align:center;font-size:30px;color:${C.mute}`, `data-auto data-in="fade 700ms @1.1s"`, 'Scroll — the story moves, you decide how fast.');
el('hero-hint', `left:0;top:900px;width:${W}px;text-align:center;font-size:20px;color:${C.mute}`, `data-keys="opacity: 1@0s 1@0.6s 0@1.6s; y: 0@0s 40@1.6s"`, '↓');

// ── chapter 2 · features, one pinned stage (1100–3300) ───────────────────
els.push(`<div id="c-feat" data-chapter="Features" style="position:absolute;left:0;top:1100px;width:${W}px;height:2200px"></div>`);
el('feat-title', `left:120px;top:1160px;width:520px;font-size:68px;line-height:1.05;font-weight:800;letter-spacing:-2px;margin:0`, `data-pin="1100 3000" data-in="rise 700ms @${1100 / PPS}s"`, 'Three things<br>that matter.', 'h2');
const feats = [
  ['Say it', 'One sentence is the brief. The agent builds the page; you stay in control of every layer.', C.acc],
  ['Shape it', 'Drag, retime, restyle by hand. Your edits and the agent’s write to the same files.', '#16a34a'],
  ['Ship it', 'One HTML file, a scroll video, a long picture. Same source, three exits.', '#e0731a'],
];
feats.forEach(([h, p, col], i) => {
  const a = 1250 + i * 560, b = a + 560; // each card owns a 560px window
  const keys = i === 0
    ? `opacity: 0@${s(a - 200)} 1@${s(a)} 1@${s(b - 160)} 0@${s(b)}`
    : i === feats.length - 1
      ? `opacity: 0@${s(a - 160)} 1@${s(a)}`
      : `opacity: 0@${s(a - 160)} 1@${s(a)} 1@${s(b - 160)} 0@${s(b)}`;
  const yk = `y: 60@${s(a - 160)} 0@${s(a)}` + (i < feats.length - 1 ? ` 0@${s(b - 160)} -60@${s(b)}` : '');
  el(`feat${i}`, `left:720px;top:1340px;width:600px;height:480px;border-radius:40px;background:#fff;box-shadow:0 30px 80px rgba(22,24,29,.14);padding:56px;box-sizing:border-box`,
    `data-pin="1100 3000" data-keys="${keys}; ${yk}"`,
    `<div style="width:64px;height:64px;border-radius:20px;background:${col};color:#fff;font-size:30px;font-weight:800;display:flex;align-items:center;justify-content:center">${i + 1}</div><h3 style="font-size:52px;margin:0px;padding:36px 0 18px;letter-spacing:-1px">${h}</h3><p style="font-size:26px;line-height:1.4;color:${C.mute};margin:0px">${p}</p>`);
});
el('feat-bar', `left:120px;top:1880px;width:480px;height:6px;border-radius:3px;background:#dfe5f1;overflow:hidden`, `data-pin="1100 3000"`,
  `<div data-fill="1250 2930" style="height:100%;width:0;background:${C.acc}"></div>`);

// ── chapter 3 · numbers (3400–4500) ──────────────────────────────────────
els.push(`<div id="c-num" data-chapter="Numbers" style="position:absolute;left:0;top:3400px;width:${W}px;height:1100px;background:#16181d"></div>`);
const stats = [['12800', 'pages drawn', 3560], ['36', 'design looks', 3700], ['98', '% shared code', 3840]];
els.push(`<h2 id="num-h" data-in="rise 700ms @${s(3480)}" style="position:absolute;left:0;top:3480px;width:${W}px;text-align:center;font-size:64px;color:#fff;margin:0px;letter-spacing:-2px">Numbers count when you arrive.</h2>`);
stats.forEach(([v, l, t], i) => {
  el(`stat${i}`, `left:${120 + i * 420}px;top:${t + 120}px;width:360px;text-align:center`,
    `data-in="rise 600ms @${s(t)}"`,
    `<div data-count="0 ${v} ${s(t)} 1400ms" style="font-size:120px;font-weight:800;color:#fff;letter-spacing:-4px">0</div><div style="font-size:26px;color:#9aa4bd">${l}</div>`);
});

// ── chapter 4 · depth (4600–6000) ────────────────────────────────────────
els.push(`<div id="c-depth" data-chapter="Depth" style="position:absolute;left:0;top:4600px;width:${W}px;height:1500px;background:linear-gradient(180deg,#eef1f7,#dfe5f1)"></div>`);
el('d-far', `left:100px;top:4800px;width:520px;height:520px;border-radius:260px;background:#c7d7fb`, `data-depth="0.3" data-keys="opacity: 1@28s 0@30.5s"`);
el('d-far2', `left:900px;top:5300px;width:420px;height:420px;border-radius:210px;background:#d6e3ff`, `data-depth="0.3" data-keys="opacity: 1@28s 0@30.5s"`);
el('d-mid', `left:1000px;top:4720px;width:260px;height:260px;border-radius:130px;background:#a6c0f7`, `data-depth="0.7" data-keys="opacity: 1@28s 0@30.5s"`);
el('d-near', `left:200px;top:5500px;width:200px;height:200px;border-radius:100px;background:#7fa4f2`, `data-depth="1.6" data-keys="opacity: 1@28s 0@30s"`);
el('d-card', `left:420px;top:4900px;width:600px;height:640px;border-radius:48px;background:#2f6fed;box-shadow:0 40px 90px rgba(22,24,29,.28);color:#fff;display:flex;align-items:center;justify-content:center;font-size:76px;font-weight:800;text-align:center;line-height:1.05`,
  `data-keys="rotate: -14@${s(4700)} 0@${s(5200)}; scale: 0.8@${s(4700)} 1@${s(5200)} 1.08@${s(5800)}; opacity: 0@${s(4700)} 1@${s(4950)}"`, 'Layers<br>at their<br>own pace');
el('d-cap', `left:0;top:5780px;width:${W}px;text-align:center;font-size:40px;font-weight:800`, `data-in="rise 600ms @${s(5640)}"`, 'Parallax is just depth × scroll.');

// ── chapter 5 · call to action (6200–7200) ───────────────────────────────
els.push(`<div id="c-cta" data-chapter="Start" style="position:absolute;left:0;top:6200px;width:${W}px;height:1000px"></div>`);
el('cta-h', `left:0;top:6420px;width:${W}px;text-align:center;font-size:96px;font-weight:800;letter-spacing:-3px;margin:0px;line-height:1.05`, `data-in="rise 800ms @${s(6000)} snappy"`, 'Say one sentence.', 'h2');
el('cta-b', `left:570px;top:6700px;width:300px;height:92px;border-radius:46px;background:${C.acc};color:#fff;font-size:34px;font-weight:700;display:flex;align-items:center;justify-content:center;box-shadow:0 20px 50px rgba(47,111,237,.4)`,
  `data-in="pop 600ms @${s(6150)}" data-link="#hero"`, 'Try it');

const scene = `<section id="page" data-duration="${H / PPS}s" data-pps="${PPS}" style="width:${W}px;height:${H}px;background:#f7f8fb;color:${C.ink};font-family:Inter,'Helvetica Neue',Arial,sans-serif">\n${els.join('\n')}\n</section>\n`;
writeFileSync(join(root, 'scenes/page.html'), scene);

// ── the page: a tiny runtime that reads the same words with scroll as time ─
const runtime = String(function () {
  const DW = 1440, PPS = +document.querySelector('[data-pps]').dataset.pps, WORLD = +document.querySelector('[data-world]').dataset.world;
  const view = document.getElementById('view');
  const ease = { linear: (t) => t, 'ease-in-out': (t) => t * t * (3 - 2 * t), snappy: (t) => 1 - Math.pow(1 - t, 3), ease: (t) => t * t * (3 - 2 * t) };
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const sec = (v) => (/ms$/.test(v) ? parseFloat(v) / 1000 : parseFloat(v));
  const items = [...view.children].map((e) => {
    const top = parseFloat(e.style.top) || 0;
    const o = { e, top, anchor: Math.max(0, top - 450), depth: e.dataset.depth != null ? +e.dataset.depth : 1, base: e.style.transform };
    o.auto = e.hasAttribute('data-auto');
    if (e.dataset.pin) { const [a, b] = e.dataset.pin.split(' ').map(Number); o.pin = [a, b]; }
    if (e.dataset.in) { const m = e.dataset.in.match(/^(\w+)\s+(\S+)\s+@(\S+)(?:\s+(\w+))?/); o.in = { kind: m[1], dur: sec(m[2]), at: sec(m[3]), ease: ease[m[4]] || ease.ease }; }
    if (e.dataset.keys) o.keys = e.dataset.keys.split(';').map((t) => { const [p, rest] = t.split(':'); const ks = []; const w = rest.trim().split(/\s+/); w.forEach((x) => { const mm = x.match(/^(-?[\d.]+)@(\S+)$/); if (mm) ks.push([sec(mm[2]), +mm[1]]); }); return [p.trim(), ks]; });
    o.count = e.querySelector('[data-count]');
    if (o.count) { const [f, t, at, d] = o.count.dataset.count.split(' '); o.cnt = { f: +f, t: +t, at: sec(at), dur: sec(d) }; }
    return o;
  });
  const fills = [...document.querySelectorAll('[data-fill]')];
  const chapters = [...view.querySelectorAll('[data-chapter]')].map((e) => ({ name: e.dataset.chapter, top: parseFloat(e.style.top) }));
  const nav = document.getElementById('nav'), bar = document.getElementById('bar');
  chapters.forEach((c, i) => { const a = document.createElement('a'); a.href = '#' + c.name.toLowerCase(); a.title = c.name; a.innerHTML = '<i></i><span>' + c.name + '</span>'; a.onclick = (ev) => { ev.preventDefault(); go(c.top); }; nav.appendChild(a); c.a = a; });
  let S = 1; const T0 = performance.now(); let tick = () => { frame(); if (performance.now() - T0 < 3500) requestAnimationFrame(tick); };
  const go = (designY) => scrollTo({ top: designY * S, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  function fit() { S = innerWidth / DW; view.style.transform = 'scale(' + S + ')'; document.body.style.height = WORLD * S - 0 + 'px'; frame(); }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function frame() {
    const sy = scrollY / S, T = sy / PPS; // scroll px (design units) → "time"
    for (const o of items) {
      let dy = -o.anchor - (sy - o.anchor) * o.depth;
      if (o.pin) dy = -sy + clamp(sy - o.pin[0], 0, o.pin[1] - o.pin[0]);
      let x = 0, y = 0, sc = 1, rot = 0, op = 1;
      if (o.in) { const Te = o.auto ? (performance.now() - T0) / 1000 : T; const p = reduced ? 1 : o.in.ease(clamp((Te - o.in.at) / o.in.dur)); op *= p; if (o.in.kind === 'rise') y += (1 - p) * 60; if (o.in.kind === 'pop') sc *= 0.6 + 0.4 * p + Math.sin(p * Math.PI) * 0.08; if (o.in.kind === 'zoom') sc *= 0.9 + 0.1 * p; }
      if (o.keys && !reduced) for (const [p, ks] of o.keys) {
        let v; if (T <= ks[0][0]) v = ks[0][1]; else if (T >= ks[ks.length - 1][0]) v = ks[ks.length - 1][1];
        else for (let i = 1; i < ks.length; i++) if (T <= ks[i][0]) { const u = (T - ks[i - 1][0]) / (ks[i][0] - ks[i - 1][0]); v = ks[i - 1][1] + (ks[i][1] - ks[i - 1][1]) * ease['ease-in-out'](u); break; }
        if (p === 'opacity') op *= v; else if (p === 'y') y += v; else if (p === 'x') x += v; else if (p === 'scale') sc *= v; else if (p === 'rotate') rot += v;
      }
      const vis = (o.top + dy) > -1400 && (o.top + dy) < innerHeight / S + 1400;
      o.e.style.visibility = vis ? '' : 'hidden';
      if (!vis) continue;
      o.e.style.opacity = op; o.e.style.pointerEvents = op < 0.5 ? 'none' : '';
      o.e.style.transform = 'translate3d(' + x + 'px,' + (dy + y) + 'px,0) scale(' + sc + ') rotate(' + rot + 'deg)';
      if (o.cnt) { const p = reduced ? 1 : ease.snappy(clamp((T - o.cnt.at) / o.cnt.dur)); o.count.textContent = Math.round(o.cnt.f + (o.cnt.t - o.cnt.f) * p).toLocaleString('en-US'); }
    }
    for (const f of fills) { const [a, b] = f.dataset.fill.split(' ').map(Number); f.style.width = clamp((sy - a) / (b - a)) * 100 + '%'; }
    bar.style.transform = 'scaleX(' + clamp(sy / (WORLD - innerHeight / S)) + ')';
    let cur = 0; chapters.forEach((c, i) => { if (sy + innerHeight / S * 0.4 >= c.top) cur = i; }); chapters.forEach((c, i) => c.a.classList.toggle('on', i === cur));
  }
  addEventListener('scroll', () => requestAnimationFrame(frame), { passive: true });
  addEventListener('resize', fit); fit(); tick();
  const h = location.hash.slice(1), c = chapters.find((c) => c.name.toLowerCase() === h); if (c) go(c.top);
  document.querySelector('[data-link]')?.addEventListener('click', () => go(0));
  window.__td = { frame, S: () => S };
});
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Scroll long page — prototype</title>
<style>
html,body{margin:0}body{background:#f7f8fb;font-family:Inter,'Helvetica Neue',Arial,sans-serif;color:${C.ink}}
#view{position:fixed;left:0;top:0;width:${W}px;height:${7200}px;transform-origin:0 0;overflow:hidden;will-change:transform}
#view>*{will-change:transform,opacity}
#bar{position:fixed;left:0;top:0;height:4px;width:100%;background:${C.acc};transform-origin:0 0;transform:scaleX(0);z-index:9}
#nav{position:fixed;right:22px;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:14px;z-index:9}
#nav a{display:flex;align-items:center;justify-content:flex-end;gap:10px;color:${C.mute};text-decoration:none;font-size:13px}
#nav a span{opacity:0;transition:opacity .2s}#nav a:hover span,#nav a.on span{opacity:1}
#nav i{width:9px;height:9px;border-radius:50%;background:#b9c1d6;transition:.2s}#nav a.on i{background:${C.acc};transform:scale(1.4)}
@media (max-width:700px){#nav{display:none}}
</style></head><body><div id="bar"></div><nav id="nav"></nav>
<div id="view" data-world="${H}" data-pps="${PPS}">
${els.join('\n')}
</div><div data-world="${H}" data-pps="${PPS}" style="display:none"></div>
<script>(${runtime})()</script></body></html>`;
mkdirSync(join(root, 'out'), { recursive: true });
writeFileSync(join(root, 'out/long-page.html'), page);
console.log('ok', page.length, 'bytes');
