// Writes scenes/page.html: a long page told with motion's own words, scroll position as the clock.
// node build.mjs   (1 s of scene time = 200 px of scroll; chapters are data-beats)
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = dirname(fileURLToPath(import.meta.url));
const PPS = 200, W = 1440, VIEW = 900, WORLD = 7200;
const s = (px) => `${+(px / PPS).toFixed(3)}s`;
const C = { ink: '#16181d', mute: '#5b6275', acc: '#2f6fed' };
const out = [];
const box = (id, css, attrs = '', inner = '') => out.push(`<div id="${id}"${attrs ? ' ' + attrs : ''} style="position:absolute;${css}">${inner}</div>`);
const text = (id, css, attrs, str, tag = 'p') => out.push(`<${tag} id="${id}"${attrs ? ' ' + attrs : ''} style="position:absolute;margin:0px;${css}">${str}</${tag}>`);
const ch = { hero: 0, features: 1100, numbers: 3400, depth: 4600, start: 6200 };

// hero
box('orb1', 'left:120px;top:140px;width:520px;height:520px;border-radius:260px;background:#c7d7fb', `data-depth="0.35" data-keys="opacity: 1@3.5s 0@5.5s"`);
box('orb2', 'left:960px;top:420px;width:360px;height:360px;border-radius:180px;background:#d6e3ff', `data-depth="0.55" data-keys="opacity: 1@3.5s 0@5.5s"`);
box('orb3', 'left:1180px;top:90px;width:180px;height:180px;border-radius:90px;background:#a6c0f7', `data-depth="1.4" data-keys="opacity: 1@3s 0@4.5s"`);
text('hero-k', `left:0px;top:300px;width:${W}px;text-align:center;font-size:22px;letter-spacing:6px;color:${C.acc};font-weight:700`, '', 'TINGLY DESIGN');
text('hero-h', `left:0px;top:350px;width:${W}px;text-align:center;font-size:120px;line-height:1.02;font-weight:800;letter-spacing:-4px`, '', 'One long page.<br/>No pages.', 'h1');
text('hero-p', `left:0px;top:640px;width:${W}px;text-align:center;font-size:30px;color:${C.mute}`, '', 'Scroll — the story moves, you decide how fast.');

// features: a pinned title, three cards that trade places
text('feat-title', 'left:120px;top:1160px;width:520px;font-size:68px;line-height:1.05;font-weight:800;letter-spacing:-2px', `data-pin="@features @numbers-lead" data-in="rise 700ms @${s(1000)}"`, 'Three things<br/>that matter.', 'h2');
const feats = [['Say it', 'One sentence is the brief. The agent builds the page; you stay in control of every layer.', C.acc], ['Shape it', 'Drag, retime, restyle by hand. Your edits and the agent’s write to the same files.', '#16a34a'], ['Ship it', 'One HTML file, a scroll video, a long picture. Same source, three exits.', '#e0731a']];
feats.forEach(([h, p, col], i) => {
  const a = 1250 + i * 560, b = a + 560;
  const op = i === 0 ? `0@${s(a - 200)} 1@${s(a)} 1@${s(b - 160)} 0@${s(b)}` : i === 2 ? `0@${s(a - 160)} 1@${s(a)}` : `0@${s(a - 160)} 1@${s(a)} 1@${s(b - 160)} 0@${s(b)}`;
  const y = `60@${s(a - 160)} 0@${s(a)}` + (i < 2 ? ` 0@${s(b - 160)} -60@${s(b)}` : '');
  box(`feat${i}`, 'left:720px;top:1340px;width:600px;height:480px;border-radius:40px;background:#fff;box-shadow:0 30px 80px rgba(22,24,29,.14);padding:56px;box-sizing:border-box', `data-pin="@features @numbers-lead" data-keys="opacity: ${op}; y: ${y}"`,
    `<p id="f${i}-n" style="margin:0px;width:64px;height:64px;border-radius:20px;background:${col};color:#fff;font-size:30px;font-weight:800;text-align:center;line-height:64px">${i + 1}</p><h3 id="f${i}-h" style="margin:0px;padding:36px 0px 0px;font-size:52px;letter-spacing:-1px">${h}</h3><p id="f${i}-p" style="margin:0px;padding:18px 0px 0px;font-size:26px;line-height:1.4;color:${C.mute}">${p}</p>`);
});
box('feat-bar', `left:120px;top:1880px;width:480px;height:6px;border-radius:3px;background:#dfe5f1`, `data-pin="@features @numbers-lead"`, '');
box('feat-fill', `left:120px;top:1880px;width:0px;height:6px;border-radius:3px;background:${C.acc}`, `data-pin="@features @numbers-lead" data-keys="width: 0@${s(1250)} 480@${s(2930)}"`, '');

// numbers: a dark chapter, counted when it arrives
box('num-bg', `left:0px;top:${ch.numbers}px;width:${W}px;height:1100px;background:#16181d`, '', '');
text('num-h', `left:0px;top:3480px;width:${W}px;text-align:center;font-size:64px;color:#fff;letter-spacing:-2px`, `data-in="rise 700ms @${s(3300)}"`, 'Numbers count when you arrive.', 'h2');
[['12800', 'pages drawn', 3560], ['36', 'design looks', 3700], ['98', '% shared code', 3840]].forEach(([v, l, t], i) => {
  const x = 80 + i * 440;
  text(`stat${i}`, `left:${x}px;top:${t + 120}px;width:400px;text-align:center;font-size:104px;font-weight:800;color:#fff;letter-spacing:-4px`, `data-in="count 1400ms @${s(t - 150)}"`, v);
  text(`statl${i}`, `left:${x}px;top:${t + 270}px;width:400px;text-align:center;font-size:26px;color:#9aa4bd`, `data-in="fade 600ms @${s(t - 100)}"`, l);
});

// depth: layers drifting at their own pace, one card turning to face you
box('d-bg', `left:0px;top:${ch.depth}px;width:${W}px;height:1500px;background:#e8edf7`, '', '');
box('d-far', 'left:100px;top:4800px;width:520px;height:520px;border-radius:260px;background:#c7d7fb', `data-depth="0.3" data-keys="opacity: 1@28s 0@30.5s"`);
box('d-far2', 'left:900px;top:5300px;width:420px;height:420px;border-radius:210px;background:#d6e3ff', `data-depth="0.3" data-keys="opacity: 1@28s 0@30.5s"`);
box('d-mid', 'left:1000px;top:4720px;width:260px;height:260px;border-radius:130px;background:#a6c0f7', `data-depth="0.7" data-keys="opacity: 1@28s 0@30.5s"`);
box('d-near', 'left:200px;top:5500px;width:200px;height:200px;border-radius:100px;background:#7fa4f2', `data-depth="1.6" data-keys="opacity: 1@28s 0@30s"`);
box('d-card', 'left:420px;top:4900px;width:600px;height:640px;border-radius:48px;background:#2f6fed;box-shadow:0 40px 90px rgba(22,24,29,.28)', `data-keys="rotate: -14@${s(4700)} 0@${s(5200)}; scale: 0.8@${s(4700)} 1@${s(5200)} 1.08@${s(5800)}; opacity: 0@${s(4700)} 1@${s(4950)}"`,
  `<p id="d-card-t" style="margin:0px;padding:150px 0px 0px;color:#fff;font-size:76px;font-weight:800;text-align:center;line-height:1.05">Layers<br/>at their<br/>own pace</p>`);
text('d-cap', `left:0px;top:5780px;width:${W}px;text-align:center;font-size:40px;font-weight:800`, `data-in="rise 600ms @${s(5640)}"`, 'Parallax is just depth × scroll.');

// start
text('cta-h', `left:0px;top:6420px;width:${W}px;text-align:center;font-size:96px;font-weight:800;letter-spacing:-3px;line-height:1.05`, `data-in="rise 800ms @${s(6000)} snappy"`, 'Say one sentence.', 'h2');
box('cta-b', `left:570px;top:6700px;width:300px;height:92px;border-radius:46px;background:${C.acc};color:#fff;box-shadow:0 20px 50px rgba(47,111,237,.4)`, `data-in="pop 600ms @${s(6150)}"`,
  `<p style="margin:0px;padding:24px 0px 0px;font-size:34px;font-weight:700;text-align:center">Try it</p>`);

const beats = `hero 0s, features ${s(ch.features)}, numbers-lead ${s(ch.numbers - 400)}, numbers ${s(ch.numbers)}, depth ${s(ch.depth)}, start ${s(ch.start)}`;
// the phone's layout (390 wide): the vertical rhythm, and so every time, stays; only the horizontal layout and the type change
const NARROW = {
  orb1: 'left:-80px;top:200px;width:360px;height:360px;border-radius:180px', orb2: 'left:200px;top:520px;width:260px;height:260px;border-radius:130px', orb3: 'left:290px;top:90px;width:100px;height:100px;border-radius:50px',
  'hero-k': 'left:0px;top:260px;width:390px;font-size:15px;letter-spacing:4px', 'hero-h': 'left:0px;top:300px;width:390px;font-size:42px;letter-spacing:-2px', 'hero-p': 'left:30px;top:520px;width:330px;font-size:20px',
  'feat-title': 'left:24px;top:1160px;width:342px;font-size:40px', 'feat-bar': 'left:24px;top:1880px;width:342px', 'feat-fill': 'left:24px;top:1880px',
  'num-h': 'left:24px;top:3480px;width:342px;font-size:36px', 'd-far': 'left:-60px;top:4800px;width:340px;height:340px;border-radius:170px', 'd-far2': 'left:220px;top:5300px;width:260px;height:260px;border-radius:130px', 'd-mid': 'left:290px;top:4720px;width:140px;height:140px;border-radius:70px', 'd-near': 'left:20px;top:5560px;width:120px;height:120px;border-radius:60px',
  'd-card': 'left:45px;top:4900px;width:300px;height:520px;border-radius:36px', 'd-card-t': 'padding:110px 0px 0px;font-size:40px', 'd-cap': 'left:20px;top:5780px;width:350px;font-size:26px',
  'cta-h': 'left:20px;top:6420px;width:350px;font-size:38px', 'cta-b': 'left:45px;top:6700px;width:300px',
};
feats.forEach((_, i) => Object.assign(NARROW, { [`feat${i}`]: 'left:24px;top:1340px;width:342px;height:440px;border-radius:32px;padding:36px', [`f${i}-h`]: 'padding:28px 0px 0px;font-size:38px', [`f${i}-p`]: 'padding:14px 0px 0px;font-size:21px' }));
[0, 1, 2].forEach((i) => Object.assign(NARROW, { [`stat${i}`]: `left:${12 + i * 126}px;top:3720px;width:126px;font-size:34px;letter-spacing:-1px`, [`statl${i}`]: `left:${12 + i * 126}px;top:3790px;width:126px;font-size:14px` }));
const withNarrow = out.map((h) => h.replace(/^(<\w+ id="([^"]+)")/, (m, head, id) => (NARROW[id] ? `${head} data-narrow="${NARROW[id]}"` : m)));
const narrowView = 844;
const html = `<section id="page" data-scroll-narrow="${WORLD}px ${narrowView}px ${PPS}" data-duration-narrow="${s(WORLD - narrowView)}" data-scroll="${WORLD}px ${VIEW}px ${PPS}" data-duration="${s(WORLD - VIEW)}" data-beats="${beats}" style="background:#f7f8fb;color:${C.ink};font-family:Inter, Arial, sans-serif">\n${withNarrow.join('\n')}\n</section>\n`;
writeFileSync(join(root, 'scenes/page.html'), html);
console.log('ok', out.length, 'elements');
