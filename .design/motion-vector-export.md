# Motion as vector assets: Lottie, dotLottie, animated SVG and transparent WebM

Status: **已实施** (layer 05 of [motion-stack.md](./motion-stack.md)). Text as glyph outlines, fitted beziers and the editor's "Lottie-safe" project setting are open (§6).

## 1. Problem

A motion piece leaves today as a video (MP4, WebM, GIF) or a player page. Column 2 of [motion.md](./motion.md) §1 — the animated asset a developer drops into an app or a web page, or an overlay an editor lays over footage — needs files that keep layers and timing, or at least transparency: Lottie / dotLottie for apps, an SVG that plays itself for the web, a WebM with alpha for an editing timeline.

## 2. Where the information lives

| Needed | Who knows it |
|---|---|
| How each element moves at any moment | The plans (`planScene`) and the pure sampler `sampleScene` (layer 01), without a browser |
| Where each element sits, what it looks like | Only the page: layout is flexbox and type in the scene's fonts |

So an export is two halves, and each lives where its information is:

1. **Capture** (sandbox `motionExport.ts` → `exportLayers`): the runtime cancels every animation (`MotionStage.clear()`, the page as written), then for each scene picks the layers (`vectorLayerIndexes`: the section and every element with a plan) and reads each one's layout box, written opacity and nearest layer ancestor. A plain box (one background colour, one uniform solid border, one radius, no text of its own, nothing else painted inside it but other layers) becomes a **vector rectangle**; anything else becomes a **picture of what it paints itself**: the section is drawn with `FrameRasterizer`, every other element hidden by `visibility` (layout kept), its animated descendants hidden, its ancestors' opacity forced to 1, then cropped to the painted pixels round its box (with room for a shadow). The capture carries the runtime's own element list, so the plans the writers rebuild index exactly what was drawn (`drawSlideArt` and per-format rules change the list; the source alone would drift). The stage is sought back afterwards.
2. **Writers** (core `motionVector.ts`, pure): `vectorModel` rebuilds the `MotionModel` from the capture (`motionModelOf`, shared with `buildMotionModel`); `motionLottie`, `motionDotLottie` and `motionSvg` sample every frame of the file and keep only the frames a straight line cannot stand for (`keepFrames`, within 0.05 px / degree).

Baking every frame was chosen over translating easings: springs (`linear()`), `steps()`, the per-key easings of `data-keys`, `add` composites and the `rise`/`pop` presets all come out right by construction, and the file agrees with the video frame by frame. Straight runs collapse to two keys, so files stay small (a 3 s piece with a spring, a rise and a wipe: 26 KB of Lottie, most of it the pictures).

## 3. Mapping

| Piece | Lottie | Animated SVG |
|---|---|---|
| Scene | A precomp (`assets[]`) placed by a root layer with `ip`/`op`/`st` at its window; a marker per scene | A `<g data-scene>` whose opacity steps on at its start and off at its end |
| Transition fade / push | Opacity or position keys on the root layer with the runtime's curve `cubic-bezier(.4,0,.2,1)` as Lottie easing | Baked onto the scene group |
| Layer | Image (`ty 2`), shape (`ty 4`, fill and border groups) or null (`ty 3`, nothing painted); `parent` = nearest layer ancestor | A nested `<g>` (so a parent's motion carries its children) with `<image>` or `<rect>` |
| translate / rotate / scale | `ks.p` (box centre against the parent's origin, plus the translation), `ks.r`, `ks.s`; anchor = box centre | `translate` / `rotate` / `scale` keyframes, `transform-origin` at the box centre |
| opacity | Lottie parents carry transforms only, so each layer's key is the product of its ancestors' | Own value (groups nest) |
| `wipe` / `type` clip | A rectangle mask whose right edge moves | `clip-path: inset()` against the box |
| blur | Gaussian Blur effect (`ty 29`, blurriness = r / 0.3), the sum of ancestors' | `filter: blur()` |
| `count` | The final number (a picture) | Same |
| motion.json `background` | A solid layer under everything, only when set to a plain colour | A `<rect>` |
| `loop` | — (players loop on their own) | `animation-iteration-count: infinite` |

The written opacity of an element no animation touches is kept on its layer; one an animation fades is replaced by it, as in CSS.

## 4. The Lottie-safe check

`vectorCheck(motion, sources, format)` reads the files and lists what does not go as it plays in the video: errors (left out) for `<x-embed>` / `<iframe>` / `<canvas>` and `<video>`; warnings for a blend mode (it only blends inside its own picture), a counting number, a blur (some players skip the effect), magic move (plays as a fade), an animated GIF (a still), sound, a background that is not a plain colour. The CLI prints them after `Wrote …`; the editor says them in a toast after the download. They are not part of `check`: an MP4 has none of these limits.

## 5. Entrances

- Editor: Import / Export → Transparent WebM, Lottie (.json), dotLottie (.lottie), Animated SVG. The three vector items run in the tab (the player frame captures, core writes, `download`); fonts come in as `frameFonts` does for pictures.
- Command line and MCP: `export --as lottie | dotlottie | svg | webm` (`KIND_CLI.motion.formats`), one file per format in `renders/`. The vector capture mounts the piece in the machine's Chrome with `motion.js` and `export.js` inline (`captureMotionVector` in `render.ts`); a face whose `src` is a project file is handed to the pictures as an inline `@font-face`, a web font by address falls back.
- **Transparent WebM** is the server route only: the page's default background and the piece's background are cleared, screenshots keep alpha, and ffmpeg writes VP9 `yuva420p` with `alpha_mode=1` (the browser encoders keep no alpha). The menu item is disabled, with a reason, when the machine has no Chrome and ffmpeg. Whatever no scene paints is see-through; a scene with a background paints it.

## 6. Verification and open points

- Unit (`packages/core/test/motionVector.test.ts`): Lottie structure, timeline, push transition, every frame of a spring and a rise against `sampleScene`, mask and blur, dotLottie archive, SVG parsed with happy-dom, the check. CLI (`apps/server/test/motionVector.test.ts`, runs where Chrome and the built sandbox exist): all three formats written and read back. e2e `export`: the three menu items download files that parse.
- Measured by hand once: a 3.1 s piece with a bouncy rise, a snappy x/rotate track, a wipe with a shadow, a fade transition and a pop, rendered by lottie-web 5.12 (SVG renderer) and the SVG in Chromium, against the MP4 at 8 frames: mean difference 1.1–1.3 of 255 per pixel, the rest being the video's compression.
- Open: text as glyph outlines (opentype.js) instead of pictures; fitting beziers instead of baked frames, for files a person edits in After Effects; the editor's "Lottie-safe" setting that warns while editing; layer 02's vocabulary (stagger, splits, `data-to`, paths, magic move) gets its mapping when it is integrated — anything the sampler knows comes for free, a new picture change (`data-to` text) needs a second picture; ancestors' clips do not clip descendants in either file; a static CSS transform on a layer is measured as its bounds.
