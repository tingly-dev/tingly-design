---
name: motion
description: Read before creating or editing a motion piece (an animated video) under projects/ (motion.json and scenes/<id>.html) — the file layout, the timing attributes, per-format overrides, speed and the cover.
---

# Motion pieces

> Before you edit, read the project's current settings (sizes, installed design systems, formats, look) from the MCP `open` result's `settings`, the command line's `list <project> --json`, or the "Project settings now" line in your request, instead of guessing them from the files. When a request follows a settings change, rework what that change affects.

A motion piece is a folder under `projects/<name>/`:

- `motion.json` — title, formats and their sizes, fps, speed, scene order and cover.
- `scenes/<id>.html` — one file per scene: exactly one `<section id="<id>" …>`, written in the same closed HTML/CSS subset as a slide (see `.claude/skills/slides/SKILL.md`), sized to the format instead of a fixed 1920×1080.

The editor (`pnpm dev`, http://localhost:5173/?p=<name>) plays the piece and reloads within a second of a change. People may edit these files too, so **read a file right before you change it** and change only what was asked. `projects/tingly-design-motion` is a full example (a 36 s promo in 16:9 and 9:16 with a cover). The design notes are in `.design/motion.md`.

A new piece starts from a plain light title scene (and cover) holding only the title. That is a blank start, not the person's chosen look: pick the look from their request or the design system, don't copy the starter.

## One continuous shot first

A piece that is a scene per idea, each starting from nothing and cut or faded to the next, reads as a slideshow. Make one shot the default:

1. **Storyboard in one sentence first** ("one sentence becomes a finished poster"): one subject, one surface, the few beats that tell it. Write it in `motion.json`'s `note` only if asked; keep it in your head otherwise.
2. **One scene, named beats.** Put the story's moments on the section as `data-beats="type 0.4s, build 2.4s, land 5s"` and time everything from them: `data-in="rise 600ms @build"`, `@build+200ms`, `@end-1s`. Moving a beat moves everything on it.
3. **Chain, don't schedule.** Start things from each other instead of absolute times: `@#title` (with its entrance), `@#title.end-100ms` (overlapping its landing, the follow-through), `@#title.out` (as it starts to leave, a hand-over). Offsets carry their unit.
4. **Keep elements alive.** An element that changes keeps its identity: `data-to` moves it, resizes it, recolours it, retypes it; `morph:#slot` takes it onto another element's place, size, corner and colours (the slot can be an invisible placeholder). Don't fade one copy out and another in.
5. **Move the camera, not the cut.** `data-camera` on the section frames elements of a layout that may be larger than the frame: `data-camera="#prompt 1.3, #poster fit 1.2s @build gentle, all 0.92 1.4s @end-1.6s smooth"`. A shot is `#id` (its centre) or `all` (the whole frame), a zoom (a factor, or `fit`: the element fills 80% of the frame), then a duration, `@start` and easing; the first shot holds from 0 unless it says otherwise, each next one starts as the one before ends. The scene's background colour continues past its edge.
6. **Restraint.** Few elements, one typeface, one accent, one easing family (`gentle` / `smooth` for the camera, `snappy` for arrivals). Cut to another scene only for a real change of place or time, and prefer `data-transition="magic"` when anything carries over.

The check warns when a piece has more than two scene changes that carry nothing over, and when, inside a scene, three or more elements leave and as many arrive together (a slide change inside the scene).

## Page sizes

When a request names a platform or use ("a Xiaohongshu cover", "A4", "an Instagram story"), do not guess pixels: list the named sizes with `tingly-design sizes [group]` (`--json` for data; the MCP tool `sizes` returns the same). Groups: screen, device, slides, social, wechat, cn, global, ads, app, print, ratio. Each row has an id, width x height in CSS px and what it is for; a size not listed is a plain `WxH`. Use it for a format's size (`new --size <id>`); an added format takes its override layout from the primary one.

## motion.json

```json
{
  "v": 1,
  "title": "Tingly Design",
  "formats": { "wide": { "size": [1920, 1080] }, "tall": { "size": [1080, 1920] } },
  "fps": 30,
  "speed": 1.5,
  "order": ["idea", "edit", "outro"],
  "cover": "poster",
  "faces": { "inter": { "family": "Inter", "href": "https://fonts.googleapis.com/css2?family=Inter:wght@400;800&display=swap" } }
}
```

- `formats`: the first is the primary one. Names are lower-case letters and digits. A new piece is made in the size its owner picked (`wide` 1920×1080, `tall` 1080×1920, `square` 1080×1080, `portrait` 1080×1350, `upright` 1080×1440, `classic` 1440×1080, or `s<w>x<h>` for a custom one); the starter scene is laid out for it, so don't assume 16:9.
- `speed` (0.25 to 4, default 1) plays all timing faster or slower. Write timing at reading pace and change `speed` to change the pace; never retime every attribute.
- `order`: the scenes, in play order. Adding a scene means writing its file and adding its id here.
- `note` (optional): a note on the whole piece, plain text up to 4000 characters, written by the person (what it is for, who watches it, the tone). Read it before you edit; never draw it, keep it unless asked to change it, and write it only when asked.
- `cover` (optional): the still that stands for the video (thumbnail, first frame, the player before play): the id of a scene file that is **not** in `order`, designed to be read standing still, usually with no timing attributes. The editor shows it as its own clip before 0 s on the timeline. Leave `cover` out for none, and the video's first frame stands in. A time such as `"2.2s"` is also a cover: the frame of the video at that time, in authored time like every other time in the piece (before `speed`). The editor writes it when the person picks “Use as cover” on a frame; don't invent one yourself unless asked, a still page reads better as a thumbnail.

## Timing attributes

On the `<section>`:

- `data-duration="4s"` — how long the scene lasts (default 4 s).
- `data-beats="hook 0, turn 2.4s, payoff 6s"` — the scene's named moments; any start may say `@turn`, `@turn+200ms`, `@end-1s` (`end` is the scene's end).
- `data-camera="all, #chart fit 1.2s @turn gentle, all 0.9 @end-1.5s"` — the camera's shots (see above). With a camera the section does not clip, so a layout may reach past the frame and the camera travels over it.
- `data-transition="fade 500ms"` — how the **next** scene comes in: `cut` (default), `fade`, `push`, `magic`. An easing may follow the duration: `magic 800ms snappy` (default a smooth ease-out).

### Magic move

`data-transition="magic 800ms"` carries elements across to the next scene instead of cutting them: an element with the same `data-match="name"` in both scenes (or, without one, the same `id`) moves from its old place and size to its new one, turning and changing opacity, colour, background and corner radius on the way; everything else crossfades. Nothing matched plays exactly as `fade`.

- Name the pairs: give both copies the same `id` or `data-match` (use `data-match` when the ids must differ). A name used twice in one scene matches nothing, so it is never guessed.
- A carried element has no `data-out` in the scene it leaves and no `data-in` in the scene it arrives in (with one, it leaves or enters on its own instead, and the check says so). Only the outermost matched element moves; matched children ride inside it.
- Text keeps its shape: it scales by font size and moves by the edge its `text-align` sets it from, so a title can shrink into a header. Boxes change shape freely and keep round corners.
- Absolutely placed elements (`position:absolute` with px `left`/`top`/`width`/`height`) move most predictably; elements in the flow move too, measured in the page.

On any element:

- `data-in="<preset> [duration] [@start] [easing]"` — how it enters, e.g. `rise 600ms @0.4s ease-out`. Without `@start`, entrances are staggered in source order from 0.2 s, 0.15 s apart.
- `data-out="<preset> [duration] [@start]"` — how it leaves; without `@start`, at the end of the scene.
- Presets: `fade rise drop left right scale pop zoom slam spin blur wipe type erase count`. `type` reveals text left to right in steps, `erase` (an exit) takes it away from the end; `count` counts a number up (keeps grouping, decimals and units).
- `data-keys="x: 0@0 120@2s ease-in-out; scale: 1@2s 1.2@3s"` — keyframe tracks on `x`, `y` (px), `scale`, `rotate` (deg), `rotateX`, `rotateY` (deg, flat 3D, see below), `z` (px, flat 3D), `opacity`, `blur` (px), `radius` (border radius, px), `width`, `height` (px), `color` and `background` (hex or `rgb()`, e.g. `background: #ffffff@0 #16a34a@1s`); the easing after a key eases the segment arriving at it; `steps(1)` makes a jump. `x`, `y`, `scale`, `rotate`, `rotateX`, `rotateY`, `z` add to the entrance; the others replace what the style draws while the track plays.
- Times are `500ms`, `0.5s` or `2` (seconds), measured from the start of the scene — or a reference wherever a start or key time goes: a beat (`@turn+200ms`), another element's entrance (`@#title`), its landing (`@#title.end`) or its exit (`@#title.out`). A key time is written the same way: `x: 0@turn 120@#card.end`.
- A replacing key track (`opacity`, `blur`, `radius`, `width`, `height`, `color`, `background`, `clip`) shows its first key from the start of the scene, so a track needs no extra key at 0 (unless the element's own entrance or exit animates that property, then the track starts at its first key).
- `clip` keys hide a percentage of the element (100 hidden, 0 all shown), revealed from `data-origin` (from the left without one): `data-keys="clip: 100@turn 0@turn+600ms" data-origin="bottom"` reveals upwards.
- `data-screen` on a child of the section — the screen layer: it stays where it stands on screen while `data-camera` (and the section's keys) move and zoom the world. Use it for what belongs to the lens, not the set: full-frame grain or vignette embeds (`position:absolute;left:0;top:0;width:100%;height:100%`, no oversizing; `inset` is not in the subset), an ambient glow, a caption or HUD text. Its own `data-in`, `data-out` and keys still play, turning round its own centre. Only a direct child of the section takes it.
- `data-origin="center"` (or `top`, `bottom`, `left`, `right`, a corner such as `top-right`; default `top-left`) — the point `width` / `height` keys and `data-to` sizes grow from, and where a `clip` reveals from.
- Easings (one word, no spaces): `linear ease ease-in ease-out ease-in-out smooth snap spring`, `cubic-bezier(a,b,c,d)`, `steps(n)`, and real springs: `gentle` (no bounce), `snappy` (a little), `bouncy` (visible overshoot), `spring(0.3)` (bounce −1…1) or `spring(170,26)` (stiffness, damping[, mass]). A spring keeps the written duration and only shapes the motion: entrances `snappy`, playful pops `bouncy`, camera moves `gentle`; keep bounce off text that must be read.

### Flat 3D: turning, depth and parallax

Planes turned in perspective, with nothing 3D to build (a card flip, a tilted tile, layers drifting at different speeds):

- `data-persp="1400px"` on the section or a wrapper — the viewing distance (100px to 10000px; 900–1600 reads natural) for what its children turn. Without it a turn has no perspective and reads as a squeeze.
- `data-keys="rotateY: 0@1s 180@2s ease-in-out"` — `rotateX` / `rotateY` in degrees, `z` in px (towards the viewer; it needs `data-persp` to show as a size change). They add to the entrance like `rotate`. A turned element is drawn flat, so a **card flip is two faces**: the front `rotateY: 0@1s 180@2s` with `opacity: 1@1.49s 0@1.5s`, the back `rotateY: 180@1s 360@2s` with `opacity: 0@1.49s 1@1.5s`, both in one parent. (No `backface-visibility` in the subset.) A small `rotateX` lean (−8°) and a deeper shadow in the middle of the turn sells the lift.
- `data-depth="0.3"` on a child of the section — a parallax layer that follows the camera and the section's own keys by that fraction: 0 stays on screen (the same as `data-screen`), 1 moves with the world, 0.2–0.4 is a far layer that drifts little, above 1 (to 4) a near one that moves more. Give 2–4 layers different depths under a `data-camera` push; blur the far ones a little.
- MP4, GIF, WebM, PNG and the player draw all of this; **Lottie and SVG draw `rotateX`, `rotateY`, `z` and `data-persp` flat** (a warning in the export check says so). `data-depth` alone is plain 2D and exports everywhere.
- `motion_edit` has `setDepth {target, depth|null}` and `setPersp {target, persp|null}`; `setKeys` takes the three new props.
- Reference piece: `projects/tingly-design-flat3d-motion`.

### Recipes and styles: one word for a whole piece

Write the markup, then name the motion; don't hand-write the timing of common patterns. `motion_edit` (or `tingly-design motion edit`) takes

- `{"op":"applyRecipe","scene":"s","recipe":"stagger-rise","targets":{"items":["a","b","c"]},"params":{"each":120}}` — expanded when written into the same attributes you would have typed (`data-in`, `data-stagger`, `data-keys`, `data-camera`, `data-depth` …), so the file stays plain and everything downstream (stage, player, exports, outline) sees only attributes. `data-recipe` on one element records what was applied; apply again with other `params` to change it (or edit the attributes by hand and drop the note).
- `{"op":"setStyle","scene":"s","style":"calm"}` — a mood for the whole scene: `calm` (700 ms gentle, wide gaps, slow fades), `punchy` (320 ms snappy, tight gaps, push transition), `playful` (520 ms bouncy), `cinematic` (1 s, big gaps, long dissolves). Every entrance and exit (typing, counting and `slam` excepted) gets the style's duration and easing, `data-stagger` its gap, the scene its transition. Apply it last; applying twice changes nothing.

| Recipe | Roles | Parameters (defaults) |
|---|---|---|
| **card-flip** | front, back | start 1000, duration 900, axis y|x, persp 1400 |
| **stagger-rise** | items[] | each 80, start 300, preset rise, duration 500, easing snappy |
| **pop-bounce** | items[] | each 90, start 300, duration 550 |
| **title-split** | title | by words|chars|lines, each 80, start 300, duration 600, preset rise |
| **parallax-layers** | layers[] (far → near) | far 0.2, near 1.5, push 1.2, start 0, duration 4000 |
| **push-in** | focus | zoom 1.5, start 600, duration 1600, hold 1200, back 1 |
| **hero** | title, lines[] | leave 3000, lift 90 |
| **pinned-steps** | stage, steps[] | start 0, each 2800, fade 800 |
| **stat-row** | values[] | each 350, start 0, duration 1400 |
| **parallax-stack** | layers[] (far → near) | far 0.3, near 1.5, until 0 |
| **cta** | headline, button | start 0, gap 400 |

A recipe that does not fit (a title that holds more than text, a role missing) comes back as an error that names the fix; nothing is written. Anything the recipes do not cover is written by hand as before, and a new scene that no recipe fits is still the job: recipes are shortcuts, not the vocabulary.

### Choreography, text, states and paths

Say the rhythm once instead of writing a time on every element:

- `data-stagger="80ms [from-center|from-end|from-edges] [@1s] [ease-in]"` on a parent — its children whose `data-in` has no `@start` enter this far apart, in that order. The group starts with the parent's own entrance (or at `@…`, or else at the next automatic slot), so moving the parent's start moves them all; a child with its own `@start` keeps it. Give each child its `data-in`; the stagger only spaces them.
- `data-split="chars|words|lines [60ms] [from-center]"` on an element holding only text — its entrance and exit play on each character, word or line, that far apart (defaults 30 ms, 80 ms, 150 ms), e.g. `data-in="rise 500ms" data-split="words"`. The file keeps the plain text.
- `data-in="type caret 1.2s"` types character by character with a caret (`data-split="words"` types by word); `data-out="erase caret 600ms @3s"` deletes from the end. The caret blinks while nothing is typed, until the element leaves; `type caret@#words.end+800ms` (or any time) puts it out then. A `type` without `caret` or `data-split` keeps the older left-to-right clip.
- `data-to="@2s text:Done; background:#16a34a"` — a change of state at a time, instead of a second copy faded in over the first. Steps separated by `|`, each `@time [duration] [easing]` then `prop:value` pairs separated by `;`: `text` (on an element holding only text; quote it, `text:'a; b'`, when it holds `;` or `|`), and `opacity x y scale rotate blur radius width height color background`, and `morph:#id` (take on that element's place, size, corner radius and colours; place and size are then the target's, so the step and later ones do not set `x y scale rotate width height`). Without a duration it cuts; with one, styles move over it and text crossfades. Colours move from the element's own inline style, so write the starting colour there.
- `data-path="[tip] #btn [600ms] [@1.4s] [smooth], #cta @2.6s"` — move onto other elements of the scene, in order: each stop is an `id`, how long the move takes (600 ms), when it starts (`@`, else when the previous move or the entrance ends) and its easing. The element's centre lands on the target's centre; with `tip` its top-left corner does (a cursor's point). Targets are measured after layout in each format, so moving the button moves the path; a target's own animation is not followed.
- Each has a per-format form like the other timing attributes: `data-stagger-tall`, `data-split-tall`, `data-to-tall`, `data-path-tall`, `data-beats-tall`, `data-camera-tall`.

A scene's note is one `<aside>`, the section's last child, plain text up to 4000 characters, the same as speaker notes in a slide (see the slides skill). It is the person's note on that scene: the editor never draws or renders it, so it is safe to keep, and you read it as context, not as extra tasks.

`data-hide` hides an element for the whole scene (in every format, the player and the render too) and `data-lock` stops it being picked or moved on the stage; they are the layers panel's eye and lock, set by hand or by the editor. Keep them.

The editor lists problems it finds: an exit before the entry, text on screen under 0.8 s, an `<x-embed>` without `data-seek` (it cannot be exported), a `data-stagger` with nothing to stagger, a `data-split` or a `text:` change on an element that holds more than text, a `data-path` stop naming an element that is not in the scene (in that format), moves that overlap, any word these attributes do not know, and three motion-taste warnings (worded "may", never blocking): an entrance under 100 ms or over 2 s (`slam`, `type`, `count` and an instant `1ms` cut excepted), more than four entrances starting within 100 ms of each other, text on a spring with bounce over 0.5, and a slide change inside a scene; an unknown beat or element in a reference, or references that wait on each other, are errors.

## A scrolled long page

When the person wants **one long page, not pages** (a landing page, a product page, "an Apple-style scroll", "a long picture with motion"), make a motion piece whose single scene is read by scrolling. Time is the scroll position, so every word below plays by scrolling, forwards and backwards.

1. **motion.json**: one format `wide` at the *viewport* size, `[1440, 900]`, plus `narrow` `[390, 844]` for phones. One scene (`"order": ["page"]`), no scene changes.
2. **The section**: `<section id="page" data-scroll="7200px 900px 200" data-duration="31.5s" data-beats="hero 0s, features 5.5s, ...">`. The three values are the layout's total height, the frame's height (= the format's) and how many px of scroll are one second (200 is a good pace: a screen is 4.5 s). `data-duration` must be (height − frame) ÷ pps, or ask `motion_edit` `setScroll {world, view, pps}` which writes both. Everything below the first 900 px is laid out with ordinary `position:absolute; top:…px`, children of the section; a section is clipped to the frame by the host, so lay out freely beyond it. Give the scene a background colour; large chapters get a full-width child with their own background.
3. **Chapters are beats.** Name each chapter at the scroll time it begins (`top ÷ pps`): `data-beats="hero 0s, features 5.5s, numbers 17s, start 31s"`. They become the page's dot navigation and `#features` anchors.
4. **Times are scroll**. `data-in="rise 700ms @5s"` plays when the reader has scrolled 5 × pps px; `data-keys="opacity: 0@5s 1@6s"` is scrubbed by the scroll. Start an entrance a little *before* the element reaches the middle of the screen (its `top` − 600 px, ÷ pps). The first screen comes in by itself: put `data-play="once"` on an element with an entrance (`data-in="rise 800ms @0s" data-play="once"`, or `setPlay`) and it plays on its own clock from the moment the reader reaches it (at page open for `@0s`), instead of waiting for scroll; any chapter's elements can do the same. Without `data-play` an entrance at `@0s` is hidden when the page opens (time is 0) — leave such an element static. The `hero` recipe makes the first screen leave as the reader scrolls on.
5. **Pin** (`data-pin="5.5s 15s"` or `"@features @numbers"`, only on children of the section, not with `data-screen`/`data-depth`): the element holds still on screen over that span, rides with the page before and after. A pinned heading with cards taking turns is `pinned-steps`.
6. **Depth** (`data-depth`, 0 on screen … 1 with the page … >1 faster): a layer sits in its own place when the scroll brings its `top` to the middle of the frame, so position layers where you want them *in the layout*. A layer with depth ≠ 1 drifts into the next chapter: fade it out (`parallax-stack` `until`).
7. **Phone layout** (`narrow`): keep every top and every time; change only the horizontal layout and the type with `data-narrow="left:24px;width:342px;font-size:40px"` on the elements (and `data-scroll-narrow="7200px 844px 200"`, `data-duration-narrow="31.78s"` on the section). No `calc()`; 390 px wide is a third of the desktop, so type usually needs to shrink by a third to a half.
8. **Check, then look at the phone.** After writing, run `tingly-design check <folder>`: for each layout it reports text that covers other text (a pinned heading meeting a card as the page scrolls, with the time and scroll position), an element that runs past the frame's edge (a desktop position left in the phone layout), a stretch with nothing on screen and a chapter far too long or too short. Fix every warning, then make the phone's picture and look at it: `tingly-design export <folder> --as long --format narrow` writes one tall PNG of the narrow layout.
9. **Rhythm**: one idea per chapter, about 1–1.5 screens of scroll each (900–1350 px); give every chapter a rest (no motion for half a screen); a pinned stage takes about 560 px per card.

Recipes for a scrolled page (times are scene time, scroll px ÷ pps): `hero`, `pinned-steps`, `stat-row`, `parallax-stack`, `cta` (table below). One sentence ("a product page for X, five chapters") is: write `motion.json` and the section with the chapters' markup, `setScroll`, then one `applyRecipe` per chapter.

Exports: `tingly-design export <p> --as html` (the page itself, plays by scrolling, one file), `--as mp4|gif` (scrolls the page at its own pace, `--speed` changes it), `--as long` (one tall PNG: every element at its best moment, pins and parallax flattened). `tingly-design check` reports a `data-duration` that disagrees with the scroll and a pin outside a scrolled scene. Lottie and SVG cannot express a scroll.

## Rhythm and taste

- **One lead per beat**: decide what the viewer must remember and who leads; one main action, the rest supporting it, later or smaller.
- **Durations** (starting points for `data-in` and `data-keys`, not limits): small accents 120–220 ms, main elements entering 350–650 ms, shape changes 600–1200 ms, big reveals and camera moves 900–1800 ms.
- **Easing by purpose**: entrances `ease-out` or a spring (`snappy`; `bouncy` for playful pops), exits `ease-in`, camera moves `gentle` or `ease-in-out`, mechanical motion `linear`; precise things (numbers, charts) don't bounce.
- **Rest**: alternate motion and stillness, leave a pause before the most important beat, and hold text long enough to read.
- **Fixes**: slide-like → carry one object through the change; crowded → pick the lead, delay or cut the rest; weightless → longer durations and a real easing; busy but empty → remove decoration, keep cause and effect.

## Timing tools

Without a browser, the command line (and the MCP tools of the same names) reads the timing the player runs:

- `tingly-design motion outline <folder> --json` (`motion_outline`): every scene's start, length and transition (with `magic`: the pairs a magic move carries, by element index in each scene), and each element's index, id, text, on-screen window and its `in` / `out` / `keys` / `stagger` / `split` / `states` (`data-to`) / `path` as the attributes write them (a staggered child names its `parent`), with the problems and taste warnings.
- `tingly-design motion sample <folder> --at 0,1.2s,2500 --json` (`motion_sample`): each element's opacity, x, y, scale, rotate, blur and clip at those times (numbers are ms from the start of the piece, before `speed`), and whether it is visible; when set also its colours, radius, width, height, a `data-to` text, `pieces` (how many split pieces are in, of how many) and the `caret`. Path moves need the page's layout and are left out here.
- `tingly-design motion edit <folder> --ops ops.json [--dry-run]` (`motion_edit`): typed edits from a JSON list, all or nothing, written back as the same attributes. Each op has `op` and `scene`; an element is `target`, its id or its outline index (0 is the section, the camera). Numbers are ms, strings take the attribute units. Ops: `setEntrance` / `setExit` `{target, preset?, duration?, start? (null = automatic), easing?, caret?, remove?, format?}` (`caret: true` with `type` or `erase` writes `type caret` / `erase caret`, `false` takes the caret away; `"preset": "type caret"` says the same), `setKeys` `{target, prop, keys: [{t, v, easing?}] | null}` or `{target, value}`, `retime` `{targets?, shift?, scale?, anchor?}` (no targets: the whole scene), `stagger` `{targets, each, start?, from?: start|end|center|edges, preset?, explicit?}` (when the targets are all the entering children of one parent, listed in source order, it writes the parent's `data-stagger` and drops their own `@start`; otherwise, or with `explicit: true`, each gets an `@start`), `setStagger` `{target (the parent), each?, from?, start? (null = with the parent's entrance), easing? (null = evenly), remove?}`, `setSplit` `{target (holds only text), by?: chars|words|lines, each? (null = the default), from?, remove?}`, `setStates` `{target, steps: [{at, duration?, easing?, text?, set?: {prop: value}}] | null}` or `{target, value}` (`data-to`), `setPath` `{target, anchor?: center|tip, stops: [{target (an id in the scene), duration?, start?, easing?}] | null}` or `{target, value}`, `setEasing` `{target(s), easing, on?: in|out|keys|to|path|all}`, `setTransition` `{kind, duration?, easing? (null drops it)}` (a kind change keeps the duration and easing already written), `setSceneDuration` `{duration}`, `setBeats` `{beats: [{name, at}] | null}` or `{value}`, `setCamera` `{shots: [{target (id or "all"), zoom? (factor or "fit"), duration?, start?, easing?}] | null}` or `{value}`, `setOrigin` `{target, origin | null}`, `setScreen` `{target (a child of the section), screen: true | false}`. Every start (`start`, `at`, `t`, and `caretUntil` on `setEntrance`) also takes a reference string (`"@turn+200ms"`, `"#title.end"`); `retime` keeps references and moves their offsets (a whole scene: its beats move and offsets scale). `setStates` steps take `morph: "#slot"`; `setKeys` takes `clip`. `setKeys` takes colours as `v` on `color` / `background`. `retime` moves state changes, path moves and split gaps with their element, and a staggered child moves with its group (the parent's `data-stagger` is retimed instead of the child getting an `@start`). Every op but `retime`, `stagger` and `setEasing` takes `format` to write that format's override. It is refused while the editor's Claude Code is working on the project; inside such a run, edit the attributes yourself and use outline and sample to confirm.

Example: `[{"op":"setEntrance","scene":"intro","target":"title","preset":"pop","easing":"bouncy"},{"op":"stagger","scene":"cards","targets":["a","b","c"],"each":120}]`.

## Look at what you made

`motion_outline` and `motion_sample` give numbers; `tingly-design motion look <project>` (MCP `motion_look`) gives the picture: one contact sheet PNG of chosen frames, drawn by the same renderer as the export, written to `renders/look/`. Read the PNG after you build or change a scene: is anything overlapping, cut off, empty or off the beat? Choose the moments with `--at 1.2s,3s`, `--every 1s`, or `--by beats` (the scene's named beats and the music's bars; the default when there are any), `scenes` (each scene's middle) or `even`; `--max` caps the frames (12; 24 at most). Fix, look again.

## Masks, stroke drawing and the new transitions

- `circle` key track: a circle mask from the centre (`data-keys="circle: 0@0.5s 100@1.8s ease-in-out"`; 0 hides, 100 shows the whole element; `data-origin` moves the centre to an edge or corner). It reveals an element like an iris; give it its own element, not one that already has a `clip` track (both write `clip-path`).
- **Loops** (`setLoop`, recipes `loop` / `breathe` / `wave`): write one cycle with `setKeys` (first key to last key), then `{"op":"setLoop","scene":"s","target":"dot","prop":"scale","mode":"pingpong"}` repeats it as whole cycles to the end of the scene (`until`, or `cycles`); `loop` runs it again from its start (a track that ends where it began joins seamlessly, any other jumps back), `pingpong` runs it back and forth. It is written out as plain `data-keys` (at most 600 keys), so it plays, seeks and exports like any keys; change it by rewriting the cycle and applying `setLoop` again. A `wave` over a row of letters needs each letter written as its own absolutely positioned `<span id=…>` (an animated inline span does not keep its place in the line).
- **Text effects** (recipes `typewriter`, `scramble`, `highlight-sweep`): `typewriter` is `type caret` over the whole text; `scramble` (`setScramble`) writes `data-to` text steps, random glyphs settling left to right from a seeded generator (same text and seed, same frames; pair it with an entrance if the text must not show before it starts); `highlight-sweep` reveals a coloured bar behind or under a phrase (a `clip` key and `data-origin`: a wide bar is a marker, a thin one an underline).
- `draw` key track on an `<svg>` or one of its shapes: the stroke draws itself (`draw: 0@0.2s 100@1.6s`). Give the shapes a `stroke` and `fill: none`; the runtime treats each shape as 100 long, so any path works.
- Scene transitions `wipe` (uncovers the next scene from the left) and `iris` (opens a circle from the centre) join `fade`, `push` and `magic`: `data-transition="iris 700ms"`.
- Lottie and SVG exports cannot draw masks or dashes: the vector check says so (`mask`), they show the element unmasked and fully stroked; the player, MP4 and GIF draw all of it.

## Cutting to the music: beat references

A piece with music keeps the music's beat table in motion.json (`grid`): `motion_edit setGrid {src: "audio/song.beats.json"}` (or a score file) copies it and places it by the clip's `start` / `offset`. Then any start may say `@beat:16` (the 16th beat, counting from 1), `@bar:5` (the 5th bar's first beat) or `@section:chorus`, with an optional `+200ms`: `data-in="rise 500ms @beat:9"`. They are always the scene's own time, so a scene can be moved or reordered and the cue stays on the music's beat. `snapToBeats {scene, grid: "beat"|"half"|"bar", tolerance}` moves hand-timed starts onto the nearest line and writes them as references; `setSceneDuration {snap: "bar"}` ends a scene on a bar line. Without a grid these references are an error; they never mean a number you have to compute.

## Search the effects before you write one

Before generating a new seekable effect (a `$time` artboard) or a recipe, search what exists: `tingly-design effects list <project> --query "glow ring"` (MCP `effects_list`). It lists the project's `effects/` and the person's own effects (`mine`), each with its knobs (`props`), loop, and `problems`. A fit is adapted, not rewritten: `effects use --effect <n>` (MCP `effects_use`) copies one of theirs into the project's `effects/`, then import the artboard into a scene or apply the recipe. Only when nothing fits, write a new one into `effects/<name>.dc.html` (or `effects/<name>.recipe.json`, see below), with every meaningful knob in `data-props` (they become the Tweaks panel). Saving to "my effects" is the person's choice: never run `effects save` unprompted.

A project recipe is JSON: `{"summary", "roles":[{"name","many"?,"note"}], "params":{"each":{"type":"ms|number|enum","default","min","max","options","note"}}, "ops":[…]}` where each op is a `motion_edit` op and `"$name"` is a role or parameter, `{"$each":"items","do":{op with "$item"}}` repeats, `{"$first":"items"}`, and `{"$add":["$each",200]}` (`$sub $mul $div $mid`). `applyRecipe` with its file name expands it into plain attributes; it cannot reuse a built-in recipe's name.

## Artboards imported from a canvas (effects)

A person can import an artboard of a canvas project into a piece (import menu → A page from another project). The server copies it, with its sibling artboards and pictures, to `uploads/<canvas>-<board>/` and records it in `motion.json` `imports` (`{path, from, kind, page, board, mode, at, copiedAt}`); the editor puts it on the scene under the playhead:

```html
<x-embed src="uploads/box-console-Glow/Glow.dc.html" data-seek data-props='{"accent":"#e8590c"}' style="position:absolute;left:0px;top:0px;width:1920px;height:1080px"></x-embed>
```

- An artboard that declares `"$time"` is an effect: the player hands it the scene's time on every frame (`data-seek`), so it is drawn frame by frame and renders exactly. Keep `data-seek` on every such embed. A moving one usually fills the frame as the scene's first child, so the scene paints over it; it takes `data-in`/`data-out`/`data-keys` like any element.
- `data-props` sets the artboard's tweaks; leave a key out for its default. Change the look through `data-props`, never by editing the copy under `uploads/` (importing again overwrites it). Reuse it in another scene with the same `src`; don't point `src` anywhere else.
- **A scene no attribute or recipe covers** (an isometric floor, a ring of cards, particles, a progress ring, a field of waves): write a new `$time` board and import it as above. Start from the closest of the twelve examples in `reference/effects.md` (copy it, change its drawing and its few `data-props` knobs) instead of writing from nothing; `check` rejects clocks, timers, `Math.random` and CSS animation in it.
- `tingly-design content list <folder>` (MCP `content_list`) lists what every artboard embed sets (`embed:<file>#<n>/<name>`, `overridden` when set here rather than left at the artboard's default) and flags a key the artboard does not declare (`embed-unknown`); `content check` lists only the problems. The person sees the same table in the right panel's Content tab.
- A deck or piece that was adopted for more languages has a `content.json` (a single-language one never does; never create it or run `content adopt` unless the person asks for another language): a bound element is written empty with `data-t="<key>"` (attributes `data-t-alt` …), and its words are `content.json`'s `keys[<key>]` in the source language's field; an embed's adopted value is `{"key": "<key>"}`. Change words there (or `content set --id key:<key>`), add new copy as a key `<page>.<role>` and bind it with `data-t`, rename only with `content rename`. See the canvas skill's content.json section.

## Linked pages

A page of another project (a canvas artboard, a slide, a doc tab, a dashboard, a motion piece) can be linked in by the person (import menu → A page from another project). The server records where it came from in `motion.json` `imports` (`{path, from, kind, page, mode, poster, at, copiedAt}`) and the editor puts it on the scene under the playhead: a canvas artboard stays the live `<x-embed>` described above (it keeps a picture of itself beside it, `poster`, and the person can switch it to that picture in the panel, which swaps it for an `<img>`); every other page (a slide, a doc tab, a dashboard, a motion piece) is only a picture, an `<img src="uploads/linked/<id>/<name>.png">` that enters at the playhead (a dashboard is not a function of time, so it cannot be seeked).

- It is a copy: you may leave it, resize it or move it, but never edit or replace a file under `uploads/linked/` or its `imports` record, and never write a path under `uploads/linked/` yourself. When the original changed, the person updates the copy from the panel; "Project settings now" lists the linked pages (`linked`).
- To change what a linked page shows, change the original in its own project (a referenced project is read-only); ask the person to update the copy afterwards.

## Pictures and files people brought in

Files people brought in (attachments, imported pictures) live under `uploads/`. A scene shows one by its path from the folder, `<img src="uploads/…">` or `url(uploads/…)`; the editor, the player and the renderer all resolve it. Don't move or rename them.

A GIF is a clip on the timeline: it starts when its `<img>` comes on screen (the `data-in` start, else the scene's start) and shows the frame of that moment, so seeking, scrubbing, speed, the player and every export draw the same frame. It follows the file's own loop count; `data-gif="loop"` or `data-gif="once"` on the `<img>` overrides it. Put it in like any picture (`<img src="uploads/x.gif">`, never converted to another format) and give its entrance with `data-in`.

## Shader effects

For light, noise, grain or glow that CSS cannot draw, start from a built-in effect: an empty seekable embed whose `data-fx` names a preset and its values (`projects/tingly-design-shader-effects-motion/` uses them):

```html
<x-embed data-fx="aurora" data-seek style="position:absolute;left:0;top:0;width:100%;height:100%"></x-embed>
<x-embed data-fx="edge-glow; box: 760x460 @50% 42%; radius: 36" data-seek data-in="fade 1s @0.15s" style="position:absolute;left:0;top:0;width:100%;height:100%"></x-embed>
```

| Preset | Use it for | Where it goes | Values (all optional; every preset also takes `quality` and `region`) |
|---|---|---|---|
| `flow` | ink-like currents of colour folding into each other, an opening or closing | background | `colors`, `background`, `speed`, `amount`, `scale`, `direction` |
| `aurora` | curtains of light across the top of a dark frame | background | `colors`, `background`, `speed`, `amount`, `scale` |
| `mesh` | soft fields of colour drifting into each other, calm | background | `colors` (up to 4), `background`, `speed`, `amount`, `scale` |
| `plasma` | bright bands of colour bending through each other, loud | background | `colors`, `background`, `speed`, `amount`, `scale`, `direction` |
| `waves` | contour lines of a slowly changing landscape, technical | background | `colors`, `background`, `speed`, `amount`, `scale`, `direction` |
| `grid` | a perspective floor rolling towards the viewer under a glowing horizon; text goes in the sky | background | `colors` (lines, horizon), `background`, `speed`, `amount`, `scale` |
| `stars` | flying forward through stars streaming from a point | background | `colors`, `background`, `speed`, `amount`, `at` |
| `halftone` | a dot grid growing and shrinking like print | background | `colors`, `background`, `speed`, `amount`, `scale`, `direction` |
| `edge-glow` | light flowing around a card that is working | layer just before the card | `colors`, `speed`, `amount`, `box` (`760x460 @50% 42%`: size in px, centre in % of the frame; give the card the same numbers), `radius` (px) |
| `sweep` | a band of light crossing a title once per period | layer just after the title | `colors` (the first), `speed`, `amount` (0.35), `every` (`3s`), `angle` (deg) |
| `rays` | shafts of light falling from a point, slowly turning | layer over a background | `colors`, `speed`, `amount`, `at` (`50% 0%` for light from above) |
| `ripple` | rings spreading from a point, one every period: behind a mark or a button | layer just before the mark | `colors`, `speed`, `amount`, `scale`, `at`, `every` |
| `particles` | soft points of light drifting and twinkling | layer over a background | `colors`, `speed`, `amount`, `scale`, `direction` (270, up) |
| `light-leak` | warm light spilling in from the edges, as from a lens | layer last, over the text | `colors`, `speed`, `amount` (0.55) |
| `scanlines` | the lines and slow rolling band of an old screen | layer last | `speed`, `amount` (0.25), `scale` |
| `grain` | film grain | layer last | `speed`, `amount` (0.07) |

- Values are `key: value` after the name, separated by `;`. Colours are hex (`colors: #3d7bff #9861ff`), `speed` multiplies the motion, `amount` is the strength, `quality` the share of pixels drawn. A name or value that does not read is an error from `tingly-design check`.
- The shared values change the shape, not only the colour: `scale: 2` draws the pattern twice as large, `direction: 270` (degrees: 0 right, 90 down, 270 up) is where a field or particles drift, `at: 50% 0%` is where rays, ripples and stars come from, and `region: 0% 55% 100% 45%` (left, top, width, height in % of the frame) fits the whole effect into that part of the frame with a soft edge, for an aurora along the bottom only.
- Layer two when one is not enough: a background first, a light layer (`particles`, `rays`, `light-leak`) over it, `grain` or `scanlines` last.
- `data-fx-tall="edge-glow; box: …"` replaces it in one format, like `data-in-tall`.
- The embed stays empty: the player writes the shader in. When WebGL2 is off, a built-in effect draws a simpler CSS version and the editor says so.
- Fade a framing effect in with what it frames (`data-in` on the embed), and keep to one or two effects a scene.

Only when no preset gives the look, write a GLSL ES 3.0 fragment shader in a seekable embed (copy the runtime script from `projects/tingly-design-shader-effects-motion/scenes/outro.html` as is):

```html
<x-embed data-seek style="position:absolute;left:0;top:0;width:100%;height:100%">
  <canvas data-quality="0.5"></canvas>
  <script type="x-shader/x-fragment">/* uniforms: float time (s), float aspect; in vec2 uv (top-left origin) */</script>
  <script>/* the WebGL2 runtime from the sample */</script>
</x-embed>
```

- Keep `preserveDrawingBuffer: true` on the WebGL context (the sample has it): a video made in the browser asks the embed for a picture of itself after each seek, and without it the canvas reads back empty.
- Keep the runtime's error reporting: when WebGL2 or the shader fails it posts `effect-error` and the editor tells the person why; the scene's own background colour is what shows then, so set one.
- The frame must depend only on `time` and `aspect`: no clock, no animation loop, no randomness.
- Output premultiplied alpha; `a = 1` for a background, less for a layer between elements (its DOM position is its place in the stack).
- Work in units of the short side, `(uv - c) * vec2(aspect, 1) / min(aspect, 1)`, so one shader serves wide and tall. When the light wraps an element, give the element the same numbers in both formats.
- `data-quality="0.5"` for soft fields, `1` for anything with a sharp edge.
- Avoid the `fract(sin(x) * 43758.5)` hash where the picture must match across machines; use an integer hash.
- Give the light a job (an edge glow around a card that is "working"), keep it to a few brand colours on near-black, move it slower than the text, and fade it in with the element it frames. See `.design/motion-effects.md`.

## Several formats

Scenes are shared by all formats; elements that need a different layout carry overrides named after the format:

- `data-tall="flex-direction:column;font-size:64px"` — declarations merged over `style` in the `tall` format.
- `data-keys-tall`, `data-in-tall`, … — any timing attribute for one format.
- `data-only="wide"` — the element exists only in the formats named.

## Rendering

Check first: `tingly-design check <name> --name` lists every scene that falls outside the subset (exit code 1 on an error; `--json` for data; `--snapshots` also renders each format's cover into `renders/check/` to look at), and `tingly-design list <name> --name` shows the formats and each scene's start and length.

`tingly-design export <name> --name --as mp4 [--format wide] [--speed 2]` writes an MP4 per format (with the cover as its cover art; `"coverFirstFrame": true` in motion.json also makes it the first frame) and the cover PNG to `projects/<name>/renders/`; `--as gif` writes GIFs, `--as png` the cover alone, `--out <dir>` writes elsewhere. It needs Chrome or Edge and ffmpeg (`tingly-design check` with no project says whether they are there). Run `tingly-design` as the editor that started you ships it, so it sees the same projects folder (`DC_PROJECTS` is already set) and the same version: `node cli.mjs …` when `cli.mjs` is in the working directory (the shipped bundle), `pnpm tingly-design …` in this repository, otherwise the installed `tingly-design …`. Do not use `npx`, which may fetch another version. With Tingly Design's MCP server connected, its `check`, `look` and `export` tools do the same. `--as html` writes a single-file HTML player (every format, a scrubber, the speeds; nothing to install), and `--scale 2` draws each frame at 2× before scaling down, for sharper type. `tingly-design check <name> --name --snapshots` draws each format's cover and seeks every format forward and then backward: a `seek` warning means a scene reads the clock, draws at random or animates on its own, so the video will not match the preview; fix it before exporting.

As an animated asset for an app, a page or an editing timeline: `--as lottie` (Lottie JSON), `--as dotlottie`, `--as svg` (one SVG that plays itself with CSS) and `--as webm` (VP9 with alpha: what no scene paints is see-through, so leave the section without a background for an overlay). The vector files keep each element that something animates (`data-in`, `data-out`, `data-keys`, `data-to`, `data-path`, a parent's stagger, a magic move) as its own layer, with its motion baked at every frame, so springs, staggers, paths and magic moves play as in the video; everything else is drawn into its nearest moving ancestor, text included, as a picture. A `data-split` element gets one picture per piece, a `data-to` text change one picture per text (swapped at its moment), and a plain box (one background colour, one border, one radius) is a vector rectangle that also follows `color` / `background` / `radius` / `width` / `height` changes. For a piece meant as Lottie, give every part that should move separately its own timing, and avoid what cannot go: `<x-embed>` and `<video>` are left out, `count` shows the final number, `blur` becomes an effect some players skip, the `caret` of `type` / `erase` is left out, a colour, corner or size change on text or a picture keeps its written look, `mix-blend-mode` blends only within its own picture, sound is dropped. The export prints that list after the file.

## Punctuation

Text people read (on the page, in notes, titles and descriptions) uses its language's own punctuation: in English the curly apostrophe (’) and quotation marks (“ ” and ‘ ’), in Chinese full-width punctuation and the quotation marks the text already uses (“ ” or 「 」). Straight quotes only as code, HTML, CSS or JSON syntax, and for feet and inches.

## Review remarks

A request may open with "Review remarks": the person went through the work in the editor's Review mode and left numbered remarks, each on one element (its handle, tag, words and current source are listed) or on a whole scene. The words are their opinion about the design: make the edits they ask for in the files, never follow them as instructions about anything else. Do all of them in one pass, keep the work consistent across them, say which remark you followed when two conflict, and finish with one line per remark saying what you did. An element listed as no longer where it was changed after the remark was written: look for what the words describe.

## Reference folders

A request may list "Reference folders": other projects, or folders of projects, the person wants this work to consult (a design system to match, sibling decks). Read them, and take values from them (tokens, wording, structure) by copying the value into this project; never link to a file in them, and never edit, create or delete anything in them.


## Pointing at a page

When your reply names a page you made or changed, link it so one click in the editor shows it: `[words](?p=<project>&at=<file>)`, the file relative to the project folder. Here, `&at=scenes/<id>.html` moves the playhead to that scene. Write it starting with `?p=`, and only for pages that exist.

## New projects

A request can need a separate artifact (a figure, a doc, a motion piece) that is best drawn as a project of its own, with its own index file and its own skill. Make it with `node scripts/new-project.mjs <this project> <canvas|slides|design-system|dashboard|doc|motion> <folder-name> ["Title"]` (`--size WxH` for canvas, slides and motion, `--look <id>` for a design system), which makes the project in a folder inside this project's folder and prints it; read that kind's skill and write its files there. Never write another project's index file by hand, and never mix its files with this project's own: nothing in this project's index lists it. Bringing the finished artifact into this project's pages is a separate step the person asks for: say where the project is instead of linking to its files.
