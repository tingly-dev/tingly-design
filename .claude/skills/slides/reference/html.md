# An HTML deck: ordinary HTML and CSS

Adapted from the original Slides type's `format.md` (refreshed 2026-12-15). Read it before you write or restyle a deck whose `deck.json` has `format`.

A deck is ordinary HTML and CSS on a fixed canvas (1920×1080, or 1440×1080 when `size` is `[1440, 1080]`): one `<section>` per slide file, with shared rules and `--variables` in `deck.css`. Tingly Design draws a slide as a browser does. The original Slides type instead reads each slide into a model and works it out to plain values, and PowerPoint export keeps native objects only where it has one, so write CSS that both draw the same. The editor's check warns about everything below.

## What won't survive

The original drops these, and so does a slide sent back to it in a Claude Design package. `→` is what to write instead; with no arrow, nothing replaces it.

- Stacking: `z-index`, `order` → source order; later elements paint on top, and all flow content paints as one layer where the first flow child sits (list backdrops first).
- Layout: `float`, `columns`, `display:table`, side-by-side `inline-block` → flex or grid. `vertical-align`, `align-content` → `align-items`. `position:fixed`, `sticky` → `absolute`. `width:fit-content` → `display:inline-block`, or `align-self:flex-start` in a flex column.
- Grid: `grid-template-areas`, `grid-area`, `grid-auto-*`, named lines → `grid-template-columns`, `grid-template-rows` and line numbers. 24 tracks at most.
- Clipping: `clip-path`, `mask` → `border-radius` with `overflow:hidden`, or an `<svg>`. `overflow:auto`, `scroll`, `clip` → `hidden`.
- Fills: `url()` backgrounds, `background-size`, `background-position` → an `<img>`. `conic-gradient`, a second gradient or image → one plain gradient, or an `<svg>`. `object-position` → `data-crop`.
- Borders: a second colour or style on one box; `outline` → `border`.
- Transforms: functions out of the order translate, rotate, scale, skew lose the whole `transform`; 3D functions; `drop-shadow()` → `box-shadow`.
- Text: `word-break`, `hyphens`, `text-wrap`, `text-overflow`, `-webkit-line-clamp` → size the box. `writing-mode` → rotate a pinned `<p>`. `font-variant`, `font-feature-settings` → `font-variant-numeric:tabular-nums`. `text-indent`.
- Inside a line a phrase keeps only colour, bold, italic and underline; a size, face, padding or pill is a block of its own. A link that isn't http(s) or mailto is dropped; its words stay.
- Selectors: attribute selectors (other than `data-*`), `:is()`, `:where()`, `:has()`, `::first-line`, `::first-letter`, nested rules → classes. `:hover`, `:focus`: nothing is interactive.
- At-rules: `@import` (never loads here either: fonts go in `faces`), `@supports`, `@container`, `@property`. `@media` is read at the slide's size.
- `transition` works only on a fragment or with `@starting-style`; nothing else changes on a slide.
- Caps: `font-size` 8–400 (24 or more on a slide), `gap` 512, `border` 16, `border-radius` 256 (a bigger circle → `<x-shape kind="ellipse">`), gradient 2–8 stops, `box-shadow` and `text-shadow` 8 layers, `filter: blur()` 20.

## Limits of a slide

200 elements, `<div>`s 15 deep, 24 pinned children in one `<div>` (split them across sibling `position:relative` hosts), 20,000 characters of text, 4,000 table cells, at most 8 `<x-embed>`s of 16 KB, an `<svg>` 52 KB.

## Pinning

As in a browser, `width` and `height` leave out padding and border: set `box-sizing:border-box` on a box whose edges you work out (the `<section>` is always the canvas size, its padding inside). The original measures a pinned child from the `<div>` it is in even when that `<div>` isn't `position:relative`; a browser doesn't, so always give the host `position:relative`.

## Motion details

- A two-keyframe one-shot of 100–333 ms plays in 334 ms; a loop that fades needs 333 ms per step, and unless it's `alternate` the jump back is a step, so `from`/`to` needs 666 ms. Keyframes with opacity or colour can't overshoot (a `cubic-bezier` past 0–1).
- Move or turn anything large or high-contrast slowly; a small spinner may go faster.
- Stage arrivals with `both`, `animation-delay:calc(var(--i) * 120ms)` and `--i` on each element; a negative delay starts a loop part-way. A loop can't start at a click: put it inside a fragment, where it runs unseen until then.
- In `@keyframes`, `translate`, `rotate` and `scale` replace the rule's `transform`: write the whole `transform` in the frames.
- Animate a drawing's parts in its inline `<svg>` (CSS `@keyframes`, or SMIL `<animate>` with a `dur` and one `begin`), and put dots on a curve there with `<animateMotion>`: boxes can't follow a path. A still, PDF and PowerPoint drop SMIL and show the element's own attributes, so write what they should show there, with no `fill="freeze"`.
- Fragments with `data-fragment-index` go first, lowest first, then file order. A `transition-delay` on the second of two sharing an index plays it after the first.
- Magic move: `data-transition="magic"` on the slide being left plus the same `id` on the matching pinned element of both slides.
- Presenting with Reduce Motion, in the editor or the downloaded HTML, plays no animation and no transition: every box shows its plain rule.

## What Tingly Design adds

- The editor's stage, thumbnails, PNG, PDF and PowerPoint draw every box in its plain rule and every fragment `.visible`, so the finished look is what you check.
- The downloaded HTML plays the deck: each slide's animations run when it shows, and the arrows step through its fragments before turning the page.
- A style the person sets in the panel is written on that one tag; a slide the person adds copies its neighbour's section classes.
