# A visual short

A visual short is a dashboard that plays, for people who would rather watch than read. It tells one finding in a few chapters on one stage, with nothing around it. Each chapter is a drawing that builds while a caption says what it shows, and the whole piece runs a minute or two. It works when one idea is on screen at a time and each mark arrives with the words that name it. Make one when the person asks for a dashboard that plays, a short, a story they can present or send round; otherwise a dashboard is a page to read.

It is still a dashboard: the same `dash.json`, datasets and `files/`, every figure marked and checked, Sources beside it. What changes is the page: three files, `files/index.html`, `files/vs.css` and `files/vs.js`, which start from the working code at the end of this file. What is left to write is the piece itself: the chapters and captions, the calcs, one function in `draws` per drawing, one in `scenes` per chapter, `fmt`, and the look of the drawings.

## Chapters

The script finds elements by class name and pairs them in order: each `.vs-ch` with one `.vs-cap`, one `.vs-mk` and one function in `scenes`. An empty `.vs-say` in each chapter keeps a row under the headline for the caption to lie over; without it the caption covers the drawing. A chapter's label names its `.vs-mk` button and, on a wide stage, shares a line with the controls, so every chapter, the title too, has a short one.

The first chapter is the title: what the piece is, the period it covers and how long it runs (`.vs-runs`, worked out from the captions, never typed). The piece rests on it, whole, and the launcher's card, a PNG and `check --snapshots` show it too. It plays only when someone presses Play or picks a chapter: motion nobody asked for distracts. The last chapter is what to do next; it stays up when the piece ends, so it ends with every mark at full strength.

A waiting chapter is faded with `opacity`, never `display: none`: under `display: none` its drawings measure 0 wide and its marks go unchecked. It is also `aria-hidden` and takes no pointer, so nothing in a chapter takes focus (no link, control or `tabindex`).

## Drawings and motion

The editor checks each marked figure against its data at any opacity and at any moment, so a mark holds its real value from the first draw. Drawings are made whole by `draws`, inside `dash.onData`, and scenes only style them (`transform`, `opacity`, a class), never write text or elements. A number that counts up is the one exception, and it is an unmarked `aria-hidden` copy laid over the marked figure (`.vs-copy`; `count` in the script does this).

Each chapter is a function of its own time `t` in seconds, whole at `t = Infinity`, so it can be held, replayed or jumped to. A CSS animation, a transition or a timer can't be, since the script doesn't know of it. A scene takes each time from `cue(i, word)`, the moment the caption reaches that word, so motion follows the words. A chapter lasts a second for every 15 characters of its caption, plus one. Under `prefers-reduced-motion` each drawing is whole at once and only the fade moves, while the sentences still take their turns.

Quick and eased out (`d3.easeCubicOut`, `moved` in the script) feels right; camera moves, 3D and bounce pull the eye away. Bars grow from zero, a value fades in once its bar lands, dots come in a quick wave. Marks are `--cds-chart-muted` first, with one accent colour on what the sentence is about; to focus, fade the rest rather than add a colour.

The stage is a container, so sizes inside it are in `cqi` (`max(14px, 2cqi)`). `.vs-draw` is a container of both its sizes: inside it `cqh` and `cqi` are 1% of its height and width, and a drawing sized from them fills it where a fixed number of pixels doesn't. A headline suits `max(18px, 3.4cqi)`, a big number `12cqi`, the source line `max(11px, 1.3cqi)`. Values are labelled on their marks; where they don't all fit, the chart gets axis numbers and a tooltip inside its drawing. A bar painted with `background` vanishes in forced colours unless it has `forced-color-adjust: none` and a system colour there.

## While the editor looks at it

The editor holds the piece still, whole at the chapter showing, while the person has Sources or the code open, is in data mode, or exports a PNG or PDF: `#dash-root` then carries `data-dash-hold`, and the script pauses and draws every chapter whole until it goes (a piece that was playing goes on). A source picked or hovered in Sources lights its marks with `data-dash-spot`, and the script turns to the chapter that holds them. Keep both observers when you change the script. The skeleton's print rules put a still of each chapter on its own page of the PDF.

## Captions

Each sentence is its own `.vs-s` span and shows alone, in a row two lines high (three on a narrow stage); under about 100 characters it doesn't cover the drawing. Captions are hidden by `opacity` alone, so a screen reader still gets every word. A sentence the data rules out gets `hidden`: the script leaves it out of the timing. `CC` turns them off. `lang` on `.vs-caps` names their language, as dash.json's `lang` does for the page.

Every number in a caption is marked and filled from the data; a word that turns on the data (up, down, the top channel) is filled too, from a `dash.calc`. What you type is the gist, which holds whatever the numbers turn out to be. A short usually tells of a period that has ended: pin its queries' dates (in the SQL, or a filter's default in `dash.json`), or the numbers move on and the words don't. A caption rounds its figures as a person would say them while the stage shows the exact ones; a rounded figure that differs from its cell is a mismatch, so the rounding is a calc and the caption's mark names it (`said` in the script). A calc can return words too ("almost half"), which nothing checks.

## What makes a good one

Suggestions, which give way to what the person asks for.

- **The frame** of a chapter is the same each time, so only the content changes: a small uppercase label for the part of the story, a one-sentence headline that states the finding and not the topic, one drawing, and a small muted source line (measure, who, dates).
- **The drawing** is the one that shows the sentence. A share of people: a 10 by 10 grid of dots that fills, then recolours. A total: one big number that counts, with what made it up beside it. A comparison: horizontal bars from zero, slightly rounded. A gap between two: two bars and a bracket naming the gap. A run of chapters that are all bars is a sign another drawing would fit somewhere.
- **The words** of a caption are one paragraph of a few short sentences, written as if said aloud, with no symbols a voice would trip on; the figure rounded ($100 for 102.08, 1,900 for 1,937), with "about" before it where it helps.
- **The stage stands alone**: tiles, filters, tabs or tables around it pull the eye from what is playing. A person who also wants the dashboard to read gets it as a second project.

## Telling the person

Say that Play starts the piece, how long it runs, and which figures the captions round.

## The code

Three files. The parts marked "the piece" are the example's own (a dataset `orders` with `channel` and `orders` columns, three chapters); replace them. The rest is the engine: copy it as it stands unless the person asks for something it doesn't do, and keep the class names it looks for. The script is one file: a page's scripts each run in a scope of their own, and its parts share names. Write the three files in one turn, `vs.css` and `vs.js` before `index.html`, so the open page never shows half of it.

`files/index.html`:

```html
<link rel="stylesheet" href="vs.css">
<div class="vs" id="short">
  <section class="vs-stage"><div class="vs-in">
    <div class="vs-chapters">
      <article class="vs-ch" id="ch-title">
        <p class="vs-label">Orders, third quarter</p>
        <h2>Where this quarter’s orders came from</h2>
        <div class="vs-say"></div>
        <div class="vs-draw"><p class="vs-big"><span class="vs-fig" data-source="total" data-field="orders" data-row="0">—</span><span class="vs-copy" aria-hidden="true"></span></p></div>
        <p class="vs-src">Orders by channel, July to September. Runs about <span class="vs-runs">—</span> seconds.</p>
      </article>
      <article class="vs-ch" id="ch-channels">
        <p class="vs-label">Channels</p>
        <h2><span class="vs-fig" data-source="top" data-field="channel" data-row="0">—</span> brought in the most orders</h2>
        <div class="vs-say"></div>
        <div class="vs-draw"><div class="vs-bars" id="bars" data-source="orders"></div></div>
        <p class="vs-src">Orders by channel, July to September.</p>
      </article>
      <article class="vs-ch" id="ch-next">
        <p class="vs-label">Next</p>
        <h2>Start the next campaign with <span class="vs-fig" data-source="top" data-field="channel" data-row="0">—</span></h2>
        <div class="vs-say"></div>
        <div class="vs-draw"><p class="vs-big"><span class="vs-fig" data-source="top" data-field="orders" data-row="0">—</span></p></div>
        <p class="vs-src">Its orders, July to September.</p>
      </article>
    </div>
    <div class="vs-caps" lang="en">
      <p class="vs-cap"><span class="vs-s">About <span class="vs-fig" data-source="said" data-field="orders" data-row="0">—</span> orders came in this quarter.</span> <span class="vs-s">Here is where they came from.</span></p>
      <p class="vs-cap"><span class="vs-s">Each bar is one channel’s orders.</span> <span class="vs-s"><span class="vs-fig" data-source="top" data-field="channel" data-row="0">—</span> led the rest.</span></p>
      <p class="vs-cap"><span class="vs-s">The channel that led is where the next campaign should start.</span></p>
    </div>
    <div class="vs-line">
      <button class="vs-mk" aria-label="Orders, third quarter"><i></i></button>
      <button class="vs-mk" aria-label="Channels"><i></i></button>
      <button class="vs-mk" aria-label="Next"><i></i></button>
    </div>
    <div class="vs-controls">
      <button class="vs-toggle" aria-label="Play"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.44 3.682L11.59 6.765C12.022 7.024 12.286 7.497 12.286 8C12.286 8.503 12.022 8.976 11.59 9.235L6.44 12.318C6.241 12.437 6.014 12.5 5.782 12.5C5.074 12.5 4.5 11.926 4.5 11.218L4.5 4.782C4.5 4.074 5.074 3.5 5.782 3.5C6.014 3.5 6.241 3.563 6.44 3.682Z"/></svg><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="3" height="9" rx=".75"/><rect x="9.5" y="3.5" width="3" height="9" rx=".75"/></svg></button>
      <button class="vs-back" aria-label="Back"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5L5.5 8L10 12.5"/></svg></button><button class="vs-next" aria-label="Next"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5L10.5 8L6 12.5"/></svg></button>
      <button class="vs-cc" aria-label="Captions" aria-pressed="true">CC</button>
    </div>
    <p class="vs-now" aria-live="polite"></p>
  </div></section>
</div>
<script src="vs.js"></script>
```

One `.vs-ch`, `.vs-cap` and `.vs-mk` per chapter, in the same order; a mark's `aria-label` is its chapter's label (the script names it again, in case the label was edited). Only the title has "Runs about … seconds". Nothing but captions goes in `.vs-caps`.

`files/vs.css`:

```css
/* the engine's part */
.vs, .vs-stage { container-type: inline-size; }
.vs-stage { box-sizing: border-box; aspect-ratio: 16 / 9; width: min(100%, calc(var(--room, 70vh) * 16 / 9)); margin-inline: auto; overflow: clip;
  background: var(--color-panel); border: 1px solid var(--color-border-line); border-radius: var(--cds-radius); color: var(--color-fg); }
@container (max-width: 800px) { .vs-stage { aspect-ratio: 1; width: min(100%, var(--room, 70vh)); } }
@container (max-width: 560px) { .vs-stage { aspect-ratio: 4 / 5; width: min(100%, calc(var(--room, 70vh) * 4 / 5)); } }
.vs-in { box-sizing: border-box; height: 100%; padding: 0 3.6cqi 3cqi; display: grid; grid-template-rows: auto minmax(0, 1fr); position: relative; }
.vs-chapters { display: grid; box-sizing: border-box; isolation: isolate; }
.vs-in, .vs-chapters, .vs-ch { grid-template-columns: minmax(0, 1fr); }
.vs-ch, .vs-cap { margin: 0; opacity: 0; transition: opacity 400ms var(--cds-ease-out); }
.vs-ch.vs-on, .vs-cap.vs-on { opacity: 1; } .vs-ch:not(.vs-on) { pointer-events: none; }
.vs-ch { grid-area: 1 / 1; display: grid; grid-template-rows: auto auto auto minmax(0, 1fr) auto; }
.vs-say { grid-row: 3; } .vs-draw { grid-row: 4; } .vs-src { grid-row: 5; }
.vs-draw { container-type: size; display: flex; flex-direction: column; justify-content: safe center; font-size: max(12px, 1.8cqi); }
.vs-in { --marks: max(24px, 4cqi); --row: 32px; --ctl: 140px; }
@media (pointer: coarse) { .vs-in { --marks: max(32px, 4cqi); --row: 52px; --ctl: 200px; } }
.vs-line { grid-area: 1 / 1; height: var(--marks); display: flex; gap: 6px; }
.vs-mk { flex: 1; min-inline-size: 0; position: relative; display: flex; align-items: center; padding: 0; border: 0; background: none; cursor: pointer; forced-color-adjust: none; outline-offset: -3px; }
.vs-mk::before { content: ''; position: absolute; inset-inline: 0; background: var(--cds-chart-muted); }
.vs-mk i { position: relative; display: block; width: 0; background: var(--color-fg); }
.vs-mk::before, .vs-mk i { height: 3px; border-radius: 3px; }
@media (forced-colors: active) { .vs-mk::before { background: GrayText; } .vs-mk i { background: CanvasText; } }
.vs-chapters, .vs-caps { grid-area: 2 / 1; }
.vs-caps, .vs-say { font-size: max(14px, 2cqi); line-height: 1.4; }
.vs-say { block-size: 2lh; } .vs-ch h2 { margin: 0.1em 0 0.3em; font-size: max(18px, 3.4cqi); line-height: 1.2; }
.vs-cap { position: absolute; inset-inline: 3.6cqi; display: grid; font-weight: var(--cds-font-weight-medium); }
.vs-s { grid-area: 1 / 1; opacity: 0; } .vs-s.vs-on { opacity: 1; }
.vs-caps { pointer-events: none; } .vs-hush .vs-caps { opacity: 0; }
.vs-label { margin: 0; padding-block: calc((var(--row) - 1lh) / 2); padding-inline-end: var(--ctl); text-transform: uppercase; letter-spacing: .06em; font-size: max(11px, 1.3cqi); color: var(--color-fg-muted); }
.vs-src { margin: 0; font-size: max(11px, 1.3cqi); color: var(--color-fg-muted); }
.vs-controls { position: absolute; inset-block-start: var(--marks); inset-inline-end: calc(3.6cqi - 6px); height: var(--row); display: flex; align-items: center; gap: 8px; transition: opacity 200ms var(--cds-ease-out); }
@media (hover: hover) { .vs-playing .vs-stage:is(.vs-idle:not(.vs-held), :not(:hover, .vs-touch)):not(:has(:focus-visible)) .vs-controls { opacity: 0; transition: opacity var(--cds-dur-slow) var(--cds-ease-out) 300ms; } }
@media (prefers-reduced-motion: reduce) { .vs-controls { transition: none !important; } }
.vs-controls > button { flex: none; height: calc(100% - 8px); min-inline-size: 24px; padding-inline: 6px; font: inherit; font-size: 13px; color: var(--color-fg); background: none; border: 0; border-radius: 6px; cursor: pointer; }
@media (hover: hover) { .vs-controls > button:hover { background: var(--cds-border); } .vs-mk:hover::before, .vs-mk:hover i { height: 5px; } }
.vs-controls > button:has(svg) { display: grid; place-items: center; padding-inline: 4px; }
.vs-controls svg { grid-area: 1 / 1; inline-size: 16px; block-size: 16px; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; }
@media (pointer: coarse) { .vs-controls > button:has(svg) { min-inline-size: 40px; } .vs-controls svg { inline-size: 20px; block-size: 20px; } }
.vs-cc[aria-pressed="false"] { color: var(--color-fg-muted); text-decoration: line-through; }
.vs.vs-playing .vs-toggle > :first-child, .vs:not(.vs-playing) .vs-toggle > :last-child { visibility: hidden; }
@container (max-width: 560px) { .vs-line { gap: 4px; } .vs-say { block-size: 3lh; } .vs-chapters { padding-top: calc(var(--row) + 4px); } .vs-label { padding: 0; } }
.vs-now { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.vs-copy { opacity: 0; }
/* On paper (the PDF): a still of each chapter, a sheet each, its whole caption under it. --i is the chapter's number, set by the script. */
@media print {
  .vs-stage { aspect-ratio: auto; width: 100%; height: auto; overflow: visible; border: 0; background: none; }
  .vs-in { display: flex; flex-direction: column; height: auto; padding: 0; }
  .vs-chapters, .vs-caps { display: contents; } .vs-line, .vs-controls, .vs-say { display: none; }
  .vs-ch { order: calc(var(--i, 0) * 2); opacity: 1; aspect-ratio: 16 / 9; } .vs-ch:not(:first-child) { break-before: page; }
  .vs-cap { order: calc(var(--i, 0) * 2 + 1); position: static; display: block; opacity: 1; margin-block-start: 1em; } .vs-s { opacity: 1; }
}

/* the piece: the look of its drawings */
.vs-big { margin: auto; display: grid; font-size: 12cqi; font-weight: var(--cds-font-weight-medium); font-variant-numeric: tabular-nums; }
.vs-big > * { grid-area: 1 / 1; }
.vs-bars { display: grid; gap: 4cqh; align-content: center; height: 100%; }
.vs-row { display: grid; grid-template-columns: minmax(6em, auto) 1fr 4em; align-items: center; gap: .6em; height: 14cqh; }
.vs-track { height: 100%; }
.vs-bar { height: 100%; border-radius: 4px; background: var(--cds-chart-muted); transform-origin: left center; forced-color-adjust: none; }
.vs-bar.vs-lead { background: var(--cds-chart-categorical-1); }
@media (forced-colors: active) { .vs-bar { background: GrayText; } .vs-bar.vs-lead { background: CanvasText; } }
.vs-val { font-variant-numeric: tabular-nums; }
```

`files/vs.js`:

```js
// ---- the piece: calcs, formats, drawings and scenes ----

// Figures as the captions say them: rounded for the ear, still numbers from the data, so the editor compares them.
dash.calc('total', {inputs: ['orders'], title: 'Orders in all', description: 'Every channel’s orders added up.',
  fn: (orders) => [{orders: d3.sum(orders, (r) => Number(r.orders))}]});
dash.calc('said', {inputs: ['total'], title: 'Orders as the caption says them', description: 'Rounded to two significant figures.',
  fn: (total) => total.map((r) => ({orders: Number(Number(r.orders).toPrecision(2))}))});
dash.calc('top', {inputs: ['orders'], title: 'The channel with the most orders', description: 'The one row with the most orders.',
  fn: (orders) => [...orders].sort((a, b) => Number(b.orders) - Number(a.orders)).slice(0, 1)});

// How a figure is written, by source and field; any other as it comes.
const fmt = {'total.orders': d3.format(','), 'said.orders': d3.format(','), 'orders.orders': d3.format(','), 'top.orders': d3.format(',')};

// One per drawing, by the id of its element: make it whole from its rows, or leave a — when there are none.
const draws = {
  bars(el) {
    const d = dash.data('orders'), rows = d.status === 'ok' ? d.data : [];
    if (!rows.length) return el.replaceChildren('—');
    const max = d3.max(rows, (r) => Number(r.orders)) || 1, lead = d3.max(rows, (r) => Number(r.orders));
    el.replaceChildren(...rows.map((r) => {
      const row = document.createElement('div'), name = document.createElement('span'), track = document.createElement('div'), bar = document.createElement('div'), val = document.createElement('span');
      row.className = 'vs-row'; track.className = 'vs-track'; bar.className = 'vs-bar'; val.className = 'vs-val vs-fig';
      if (Number(r.orders) === lead) bar.classList.add('vs-lead');
      name.textContent = r.channel;
      bar.style.width = (Number(r.orders) / max) * 100 + '%';
      Object.assign(val.dataset, {source: 'orders', field: 'orders', where: 'channel=' + encodeURIComponent(r.channel)});
      fig(val);
      track.append(bar); row.append(name, track, val);
      return row;
    }));
  },
};

// One per chapter: style what the drawings made from t, make nothing; t = Infinity is the chapter whole. Take every time from cue().
const scenes = [
  (t) => {
    const real = chs[0].querySelector('.vs-big .vs-fig'), copy = chs[0].querySelector('.vs-big .vs-copy'), total = dash.data('total');
    if (real && copy && total.status === 'ok') count(real, copy, t === Infinity ? 1 : moved(t, cue(0, 'orders'), 1.2), Number(total.data[0]?.orders ?? 0), fmt['total.orders']);
  },
  (t) => {
    chs[1].querySelectorAll('.vs-row').forEach((row, j) => {
      const at = cue(1, 'bar') + j * 0.15;
      row.querySelector('.vs-bar').style.transform = `scaleX(${moved(t, at)})`;
      row.querySelector('.vs-val').style.opacity = moved(t, at + 0.5, 0.3);
    });
  },
  () => {},
];

// ---- the engine: copy it as it stands ----

const root = document.querySelector('#dash-root'), vs = root.querySelector('.vs'), stage = vs.querySelector('.vs-stage');
const [chs, caps, mks] = ['.vs-ch', '.vs-cap', '.vs-mk'].map((q) => [...vs.querySelectorAll(q)]);
for (const set of [chs, caps]) set.forEach((el, i) => el.style.setProperty('--i', i)); // pairs each caption with its chapter on paper
const still = matchMedia('(prefers-reduced-motion: reduce)');
const words = (el) => el.textContent.replace(/\s+/g, ' ').trim();
const write = (el, s) => { if (el && el.textContent !== s) el.textContent = s; };
const says = (i) => [...(caps[i]?.querySelectorAll('.vs-s:not([hidden])') ?? [])];
const called = (i) => ['.vs-label', 'h1, h2, h3'].map((q) => chs[i]?.querySelector(q)).map((el) => (el ? words(el) : '')).find(Boolean) ?? String(i + 1);
let said = [], durs = [], cur = 0, t = Infinity, playing = false, begun = false, raf = 0, last = 0, held = false, resume = false;

// The second at which the caption of chapter i reaches `word`; 0 if it isn't there.
function cue(i, word) { return Math.max(0, said[i]?.indexOf(word) ?? 0) / 15; }
// How far a move that starts at second `from` has got at time t, 0 to 1.
function moved(t, from, len = 0.6) { return d3.easeCubicOut(Math.max(0, Math.min(1, (t - from) / len))); }
// A figure that counts up: `real` is marked and keeps its value; `copy` (unmarked, aria-hidden) lies over it and counts.
const places = (v) => { const [m, e = 0] = String(v).split('e'); return Math.min(100, Math.max(0, (m.split('.')[1] ?? '').length - e)) || 0; };
const shown = (s) => (String(s).match(/\.(\d+)/)?.[1] ?? '').length;
function count(real, copy, p, value, f = String) {
  real.style.opacity = p < 1 ? 0 : 1; copy.style.opacity = p > 0 && p < 1 ? 1 : 0;
  if (p >= 1) return;
  let s = f(value * p);
  if (shown(s) > shown(f(value))) s = f(Number((value * p).toFixed(places(value))));
  write(copy, s);
}
// The one place marked text is written: fills one mark, its row found as the editor finds it.
function fig(el) {
  const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
  const {source, field, where, row: n} = el.dataset, d = dash.data(source), rows = d.status === 'ok' && Array.isArray(d.data) ? d.data : [];
  const row = where == null ? rows[Number(n ?? 0)] : rows.find((r) => where.split('&').every((p) => {
    const i = p.indexOf('='); return i > 0 && String(r[dec(p.slice(0, i)).trim()] ?? '') === dec(p.slice(i + 1)); }));
  const v = row?.[field];
  write(el, v == null || v === '' ? '—' : (fmt[source + '.' + field] ?? String)(v));
}
const due = new Map(); // the second each sentence starts at, by its span
function timing() {
  said = chs.map((_, i) => says(i).map(words).join(' ')); durs = said.map((s) => s.length / 15 + 1);
  chs.forEach((_, i) => { let at = 0; for (const s of says(i)) { const w = words(s), j = said[i].indexOf(w, at); due.set(s, (j < 0 ? at : j) / 15); if (j >= 0) at = j + w.length; } });
  write(vs.querySelector('.vs-runs'), String(Math.max(5, Math.round(d3.sum(durs) / 5) * 5)));
}
function draw(i, t) {
  scenes[i]?.(held || still.matches || t >= durs[i] ? Infinity : t);
  const ss = says(i), k = begun ? ss.findLastIndex((s) => t >= due.get(s)) : 0;
  ss.forEach((s, j) => s.classList.toggle('vs-on', j === Math.max(0, k)));
}
function frame() {
  draw(cur, t);
  mks.forEach((m, j) => { for (const bar of m.children) bar.style.width = (j < cur ? 1 : j > cur ? 0 : t === Infinity ? Number(begun) : Math.min(1, t / durs[cur])) * 100 + '%'; });
}
function show(i, from) {
  if (i !== cur) { draw(cur, Infinity); write(vs.querySelector('.vs-now'), called(i)); }
  [cur, t] = [i, from];
  for (const set of [chs, caps]) set.forEach((el, j) => el.classList.toggle('vs-on', j === i));
  chs.forEach((ch, j) => ch.setAttribute('aria-hidden', String(j !== i)));
  for (const set of [mks, caps]) set.forEach((el, j) => (j === i ? el.setAttribute('aria-current', 'true') : el.removeAttribute('aria-current')));
  mks.forEach((m, j) => m.getAttribute('aria-label') === called(j) || m.setAttribute('aria-label', called(j)));
  frame();
}
function tick(now) {
  raf = 0;
  if (!vs.isConnected || !playing) return;
  t += last ? Math.min(0.1, (now - last) / 1000) : 0; last = now;
  if (t < durs[cur]) frame();
  else if (cur < chs.length - 1) show(cur + 1, 0);
  else return play(false);
  raf = requestAnimationFrame(tick);
}
const kick = () => { if (!raf) { last = 0; raf = requestAnimationFrame(tick); } };
function look() { vs.classList.toggle('vs-playing', playing); vs.querySelector('.vs-toggle')?.setAttribute('aria-label', playing ? 'Pause' : 'Play'); }
function play(on) { if (on && held) return; playing = on; begun ||= on; look(); frame(); if (on) kick(); }
const from = (i) => { show(Math.max(0, Math.min(chs.length - 1, i)), 0); play(true); };
const on = (q, f) => { const b = vs.querySelector('.vs-controls ' + q); if (b) b.onclick = f; };
on('.vs-toggle', () => (playing ? play(false) : t < durs[cur] ? play(true) : from(cur === chs.length - 1 ? 0 : cur)));
on('.vs-back', () => from(cur - 1));
on('.vs-next', () => from(cur + 1));
mks.forEach((m, j) => (m.onclick = () => from(j)));
on('.vs-cc', (e) => e.currentTarget.setAttribute('aria-pressed', String(!vs.classList.toggle('vs-hush'))));
// vs-idle: a mouse still for 3 s counts as gone, unless it rests on the controls (vs-held); vs-touch: a finger or pen counts as on the stage
stage.onpointermove = stage.onpointerdown = (e) => {
  const m = e.pointerType === 'mouse', move = e.type === 'pointermove', l = stage.classList;
  if (move && Math.abs(e.clientX - stage.x) + Math.abs(e.clientY - stage.y) < 4) return;
  [stage.x, stage.y] = [e.clientX, e.clientY];
  l.toggle('vs-idle', false); l.toggle('vs-touch', !m); l.toggle('vs-held', move && !!e.target.closest('.vs-controls'));
  clearTimeout(stage.idle); if (m) stage.idle = setTimeout(() => l.add('vs-idle'), 3000);
};
still.onchange = () => (vs.isConnected ? frame() : (still.onchange = null));

// The editor holds the piece (data-dash-hold: Sources or the code open, data mode, a PNG or PDF being made): pause, every chapter whole.
// A source it lights (data-dash-spot) turns the piece to the chapter that shows it.
function holdChanged() {
  const h = root.hasAttribute('data-dash-hold');
  if (h === held) return;
  held = h;
  if (held) { resume = playing; play(false); scenes.forEach((scene) => scene(Infinity)); frame(); }
  else { frame(); if (resume) play(true); }
}
function spotChanged() {
  const lit = [...root.querySelectorAll('[data-dash-spot]')];
  if (!lit.length || lit.some((el) => chs[cur]?.contains(el))) return;
  const i = chs.findIndex((ch) => ch.contains(lit[0]));
  if (i >= 0) { play(false); show(i, Infinity); }
}
const mo = new MutationObserver(() => (vs.isConnected ? (holdChanged(), spotChanged()) : mo.disconnect()));
mo.observe(root, {subtree: true, attributes: true, attributeFilter: ['data-dash-hold', 'data-dash-spot']});
new MutationObserver(() => vs.isConnected && (fit(), seat())).observe(root, {attributes: true, attributeFilter: ['style']}); // the request bar's height (--dash-foot) changed

// Lays each caption over the row its chapter keeps for it under the headline; with no row, over the top of the drawing.
function seat() {
  const top = vs.querySelector('.vs-in').getBoundingClientRect().top;
  chs.forEach((ch, i) => { const row = ch.querySelector('.vs-say, .vs-draw'); if (row && caps[i]) caps[i].style.top = row.getBoundingClientRect().top - top + 'px'; });
  if (durs.length) frame();
}
// The stage fits the frame's height: --room is what is left under its top, above the editor's request bar (--dash-foot).
const fit = () => { const cs = getComputedStyle(root); vs.style.setProperty('--room', Math.max(240, innerHeight - (vs.getBoundingClientRect().top + scrollY) - Math.max(parseFloat(cs.paddingBottom), parseFloat(cs.getPropertyValue('--dash-foot')) || 0)) + 'px'); };
let fitting = 0; // in the next frame: --room resizes the stage this observes, which in the same frame is a loop
const ro = new ResizeObserver(() => (vs.isConnected ? (fitting ||= requestAnimationFrame(() => { fitting = 0; fit(); seat(); })) : ro.disconnect()));
for (const el of [stage, ...vs.querySelectorAll('.vs-draw')]) ro.observe(el);
document.fonts.ready.then(() => vs.isConnected && seat());

// Data, a filter, the theme or the width changed: draw everything whole, fill the figures, then put the chapter showing back at t.
dash.onData(() => {
  for (const [id, f] of Object.entries(draws)) { const el = vs.querySelector('#' + id); if (el) f(el); }
  vs.querySelectorAll('.vs-fig').forEach(fig);
  holdChanged(); fit(); timing(); show(cur, t); seat();
});
```
