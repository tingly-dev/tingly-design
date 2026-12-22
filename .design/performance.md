# Performance on large projects

已实施（分批挂载、按视口挂载、平移不再重渲染大列表、手势期间只写 DOM transform、并行读文件）；测量与阈值固化在 `e2e/perf.py`；缩放的剩余开销是软件合成下的光栅化（见 §6）。

A project can hold hundreds of artboards, slides or tabs. The editor used to create one sandboxed
iframe per artboard on the page and one per slide thumbnail in a single React commit, and to rerender
the whole canvas item tree on every pointer move. On a large project that made the first screen wait
behind ~1 s of blocked main thread and made panning/zooming visibly janky. This note records what was
measured, what was changed, what the guards in the benchmark are, and what is still open.

Run it:

```bash
pnpm perf                 # e2e/perf.py: builds the fixtures, its own server + editor, writes e2e/out/perf/report.{json,md}
pnpm e2e perf             # the same through the suite runner (also in the nightly full set)
node scripts/make-perf-projects.mjs --force   # only (re)build the fixtures
```

## 1. The fixture

`scripts/make-perf-projects.mjs` writes three deterministic projects into `e2e/out/perf/projects`
(git-ignored; the sample projects and the checkout's `projects/` are never touched):

| Project | Shape | On disk |
|---|---|---|
| `perf-docs` | 40 doc tabs (some subtabs), ~12 KB of Markdown each, two pictures | ~2.3 MB |
| `perf-slides` | 80 slides in 8 sections, dense inline-styled slides | ~0.5 MB |
| `perf-canvas` | 60 artboards on one page + 240 sticky notes/shapes, 10 photos | ~10 MB |

Total ≈ 13 MB, in the 5–20 MB range the task asks for. The seed is fixed, so a baseline and a later
run measure the same bytes.

## 2. What the benchmark measures

Each is a number on the editor's own timeline (or the server's), not a stopwatch around Playwright:

| Metric | How |
|---|---|
| `open_*` | navigation start → the kind's first interactive screen (`window.__dc.getState().loaded` plus the kind's own stage). Also `open_design_settled`: until animation frames are steady again (all artboards drawn) |
| `switch_max` | opening a project of another kind in a warm browser (a switch here is a page navigation; there is no in-app kind switch) |
| `api_files_*` | `GET /api/projects/<p>/files`, measured in Python with no browser |
| `flip_p50/p95` | keydown on `ArrowRight` → the next slide's strip row is current |
| `canvas_pan/zoom_*` | rAF frame intervals while dispatching wheel events (pan, and ctrl+wheel zoom), after settling |
| `search_build_*`, `search_query_*` | the project-search index build (core `buildSearchIndex` through `apps/editor/src/search.ts`) and one `runSearch('gateway')`, per project |
| `longtask_*` | PerformanceObserver `longtask` buffered before the first interactive screen |
| `heap_mb`, `iframes`, `dom` | after the screen is up |

Guards live in `THRESHOLDS` in `e2e/perf.py`. They are regression guards with headroom for a loaded
machine or a slower runner, not the product targets below. A failed guard prints every number it saw.

## 3. Baseline and after

Measured on a shared 8-core box under heavy unrelated load (load average ≈ 7–9), dev editor (Vite,
React development build), 1440×900, DC_E2E_OFFSET=1700.

| Metric | Before | After |
|---|---|---|
| Open docs → interactive | 1252 ms | 1244 ms |
| Open slides → interactive | 1469 ms · 81 iframes | 1016 ms · 13 iframes |
| Open canvas → interactive | 2045 ms · 60 iframes | 1483 ms · 4 iframes at first screen |
| Open canvas → settled (all artboards drawn) | — | 7536 ms |
| Slides: longest main-thread task while opening | 404 ms | 231 ms |
| Canvas: longest main-thread task while opening | 942 ms | 817 ms (unchanged cause: React dev tree of 300 items) |
| Slide flip p50 / p95 | 80 / 91 ms | 83 / 88 ms |
| Canvas pan | 13.9 fps · p95 200 ms · 100 % over 50 ms | 25.9 fps · p95 50 ms · 6 % over 50 ms |
| Canvas zoom | 6.1 fps · p95 200 ms · 100 % over 50 ms | 25.4 fps · p95 50 ms · 5 % over 50 ms |
| Doc tab switch | 185 ms | 111 ms |
| `GET /files` docs / slides / canvas | 45 / 110 / 18 ms | 39 / 14 / 13 ms |

Search arrived on main after this work started, so it has no "before" from the original baseline; the
same fixtures measured on both sides of a small change (below):

| Search (docs / slides / canvas) | First measured | After |
|---|---|---|
| Index build | 1 / 80 / 25 ms (82 / 1692 / 1396 entries) | 1 / 75 / 25 ms |
| One query (`gateway`) | 12 / 69 / 30 ms | 2 / 60 / 29 ms |

Two numbers need their context: `open_*` stops when the structure is interactive, not when every
iframe has painted; `open_design_settled` says the second. The pan/zoom numbers were taken right after
the screen was up and steady frames returned; the idle frame interval is 16.7 ms (60 fps) both before
and after, so the drop is the canvas work, not a throttled page.

## 4. What was wrong

1. **Every artboard's iframe was created in one commit.** A canvas of 60 artboards blocked the main
   thread for ~950 ms creating 60 iframes (a variant with tiny board content had the same 954 ms task;
   an empty canvas had none). The first screen waited behind it.
2. **Every slide thumbnail was an iframe, all at once.** An 80-slide deck created 81 iframes in one
   commit and ran `checkSlide(parseDc(...))` for every slide during render (~60 ms of parsing+linting
   measured in Node, more in the browser). The longest task was 404 ms.
3. **Panning rerendered the whole item tree.** `Canvas` subscribed to `view`, so every pointer move
   re-rendered 60 boards + 240 notes through React (measured: a store update per frame costs ~40 ms
   on this page and 16.7 ms on an empty one). The layer transform itself is cheap; the reconciliation
   around it is not.
4. **Zooming wrote the view to the store on every wheel event, and the zoom-dependent sizes with it.**
   `Canvas`, all 60 `BoardView`s and all 240 `CanvasItem`s subscribed to `view.zoom`, so a zoom
   gesture re-rendered 300 components per frame; the artboard strips, handles and outlines also
   changed layout each frame. Measured on the fixture: a run of wheel events in one animation frame
   each took ~170 ms with the store update, while the same transform written straight to the layer
   took one frame. Even with every board and note hidden, a state write plus the transform stayed at
   ~150 ms a frame — the cost was the store/React path, not the artboards' paint.
5. **The server read a project's files one round trip after another.** 80 slide files took 110 ms
   sequentially; reading them 32 at a time takes ~14 ms.
6. Project search builds its own index in the page from the files the editor already holds
   (`apps/editor/src/search.ts`, core's `buildSearchIndex`): 1 / 75 / 25 ms for the doc / deck /
   canvas here (82 / 1692 / 1396 entries), and a query over it scans every entry. It is under the
   200 ms first-screen budget the search suite keeps, but its query is visibly slower than a
   keystroke should be on a dense deck (60 ms), so lowercasing moved into a per-entry cache and the
   tie-break sort stopped calling `localeCompare` on every hit.

## 5. What was changed

- `apps/editor/src/components/canvas/Board.tsx`: a module-level mount queue (`requestBoard`,
  `pumpBoards`) mounts artboard iframes **4 at a time** on later tasks; an `IntersectionObserver` on
  the board wrapper asks for a board when it comes within 800 px of the canvas viewport, so a canvas
  much larger than the screen only pays for the boards around it. A mounted board stays mounted. The
  `.frame` keeps its white box while an iframe is pending, and exports (`exportPng`, `snapshotBoard`,
  `pickBoard`) call `ensureBoard` so they never wait on a board that is off screen.
- `apps/editor/src/components/slides/Strip.tsx`: a thumbnail draws its `SlideFrame` and runs
  `checkSlide` only when it comes within 600 px of the strip (`IntersectionObserver`); off screen it
  is a same-sized empty box. No visual change at rest; a long deck no longer pays for every slide on
  open.
- `apps/editor/src/components/canvas/view.ts` + `Canvas.tsx`: a pan or zoom gesture is a *live* view:
  each wheel event or pointer move writes the layer's transform straight to the DOM, and the store is
  told only when the gesture stops (~140 ms of quiet, found from animation frames, not a timer) or
  before any pointer or key interaction. The store's `view` is the truth for everything outside the
  gesture (hit-testing reads `currentView()`, which is the live value during one); `fitTo`, the menus
  and external `setState` still commit at once and drop the live value. `BoardView` and `CanvasItem`
  no longer subscribe to `zoom`: screen-constant sizes (strips, handles, outlines) read a `--z`
  custom property that `Canvas` writes on the artboard nodes when a gesture settles, and the draft
  overlay is the only zoom subscriber left. The layer gets `will-change: transform` for the duration
  of a zoom gesture only; it is taken back when the gesture ends. A wheel over an artboard (the frame
  forwards it to the editor) maps into canvas coordinates from the live view and the artboard's place
  in it, with no layout read per event.
- `apps/editor/src/components/canvas/Bars.tsx` and `Overlays.tsx`: the zoom percentage is measured
  without reading layout per frame, and the note format bar only measures the stage when it is shown.
- `apps/server/src/store/files.ts`: `readFolder` reads tracked files with at most 32 reads in flight,
  keeping the original file order; `listAssets` stats a folder's files side by side.
- `packages/core/src/search.ts`: lowercased title/body are remembered per index entry (a keystroke
  re-scans the same entries), and the tie-break sort compares strings directly instead of calling
  `localeCompare` on every hit.

- Asset changes are scoped to the frames that name them (`apps/editor/src/store/assets.ts`,
  `frameRev.ts`). Before, any picture, font or sound changed outside the editor bumped one project-wide
  `assetRev`. That changed every frame's `frameBase` (`…/raw/?v=N`), so every artboard, slide or
  scene drew again and asked for all its pictures; in a protected host (an SDK embed reading pictures
  through `slideImages.ts`) every picture of every board was read again. With an 8-artboard canvas,
  writing a picture no artboard used redrew 8/8 and refetched 9 pictures. Now each changed path gets
  its own revision (`assetRevs`, still debounced 150 ms per burst), and a frame draws at the newest
  revision among the paths its texts name (by path, or by file name for a path a script assembles;
  `frameRev`). The canvas's design-system fonts use the revision of the font files only. In the same
  case nothing redraws, and replacing one artboard's picture redraws that artboard alone. A protected
  host keeps every picture it read by path and revision, reads only the ones whose revision moved or
  that were never read, and shows the previous data while a changed picture is read again. That
  memory belongs to one mounted session and goes with it (`apps/editor/test/image_cache.py`).
  `assetRev` stays the project-wide count for the lists of the folder (files pane, search). Checked by
  `apps/editor/test/assetRevs.test.ts` and `e2e/external_edit.py`'s "only the artboard that shows the
  picture draws again".

No prompt, format or write-back code was touched; the files a person gets are the same.

## 6. Product targets and what is still open

Targets from the task and where the measurements stand:

| Target | Result |
|---|---|
| Open < 2 s | docs 1.22 s, slides 1.03 s, canvas 1.48 s to the first interactive screen — met. All artboards drawn (`open_design_settled`) takes longer and is measured separately. |
| Switch kind < 500 ms | **Not met**: a switch is a full page navigation in this editor (0.67–1.68 s). Meeting 500 ms would need the other kind to stay mounted (SPA-level caching), which is a product decision, not a local optimization. |
| Page flip < 100 ms | met: 75 ms p50 / 85 ms p95. |
| Canvas interaction without obvious drops | pan 25.9 fps and zoom 25.4 fps, both p95 50 ms (was 13.9 / 6.1 fps, p95 200 ms) on this loaded, software-composited runner; idle is 60 fps. The main thread now spends ~0.1 ms per zoom frame (was ~2 ms plus a React render); what remains is compositing. |

Still open:

- **Zoom above ~30 fps on the headless fixture.** The editor's main-thread work for a zoom frame is
  now ~0.1 ms, so the measured rate is the browser's compositing rate. This runner is headless
  Chromium on SwiftShader (no GPU): a zoom with every board and note hidden still tops out at ~31 fps,
  and each kind of content costs a little (boards ~1.5 fps, notes ~2 fps, strips ~1 fps). A
  level-of-detail path (a cached picture of an artboard while the scale changes, swapped back when it
  stops) is the way to go further in software rendering, at the cost of a visible intermediate state;
  it is not done because the final picture must not change. On a machine with a hardware compositor
  the same page is expected to be much faster, but this suite cannot measure that.
- **`open_design_settled` (~7.8 s).** The first interactive screen is at ~1.3 s; the rest is the
  60 artboard iframes painting their fonts and pictures (mounted 4 at a time, all within the fit
  view). It shares the iframe cost with zoom but not the store/React path, and was left as is.
- **The first React commit of a 300-item canvas** is still ~0.8 s in the development build (mostly
  React dev element creation + layout of 7.3k nodes). Measure the production bundle (`pnpm build`)
  before treating this as a user-facing number; the dev build is what e2e runs.
- **The fixtures are text-heavy, picture-light** for slides/docs on purpose; the canvas carries 10 MB
  of pictures so image decoding is exercised.
- **Measuring in a shared-machine CI.** The guards are generous; a run on a busy runner should be read
  with the whole table, not one number.
