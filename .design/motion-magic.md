# Magic move between motion scenes

Status: **已实施** (matching, the `magic` plan kind, the sampler rule, the browser runtime, the sample `projects/tingly-design-magic-motion/`). The editor's pair marker on the transition is implemented with layer 04 ([motion-stack.md](./motion-stack.md) §6). Layer 02b of [motion-stack.md](./motion-stack.md). The agent tools list its pairs (`motion outline`) and the vector exports carry them, planned from the boxes the runtime measured ([motion-vector-export.md](./motion-vector-export.md)).

## 1. Problem

`data-transition="magic"` was accepted by motion and slides but played as a fade. The commonest "designed" beat of a promo (a card growing to fill the page, a title shrinking into a header, a logo moving to the corner) had to be faked with two overlapping copies and hand-timed keys. Keynote's Magic Move and Figma's Smart Animate show the expected behaviour: an element present in both frames is interpolated, everything else crossfades.

## 2. Identity

| Option | Verdict |
|---|---|
| Match by layer name / text / position (Keynote, Figma) | Rejected: a guess, and two same-named elements are common in generated HTML |
| `id` only | Too narrow: ids may need to differ (CSS, anchors) |
| **`data-match="name"`, else `id`** | Chosen: said by the author, readable in the file, no new syntax for the common case (the slides convention is already "same id") |

The section itself never matches. A key used twice in one scene matches nothing and is reported (`magic: "x" names more than one element…`): the pair is never guessed. An element with `data-out` in the leaving scene or `data-in` in the arriving one says how it goes or comes itself, so it is not carried (reported). When an element and its descendant are both matched, only the outermost pair moves; the descendant rides with it (nested FLIP is not attempted).

## 3. How it plays

The transition keeps the fade underneath: the arriving scene's host fades in over the leaving one, as `fade` does. On top of that each pair moves **in both scenes at once**:

- the arriving copy starts with a transform that puts it on the leaving copy's box and eases to its own (FLIP);
- the leaving copy eases from its own box to the arriving copy's;
- both wear the same in-between appearance (opacity, colour, background, radius).

So at every moment the two copies are on the same spot with the same look, and the crossfade between them is invisible: one element appears to move. Unmatched elements crossfade with their scenes. Nothing matched is exactly `fade`, frame for frame (a unit test compares the two).

Considered and left: a clone layer above both scenes (needs every inherited style copied), hiding the leaving copy (it pops), animating `width`/`height` (reflows the flow around it and is not compositor-friendly).

### Channels

| Channel | Plan | Rule |
|---|---|---|
| Position | `translate`, `composite: add` | Centre to centre; text moves by the edge its `text-align` sets (start / center / end), so lines of different widths lie on each other |
| Size | `scale: sx sy`, `add` | Box ratio per axis; text is scaled uniformly by font size (height when unknown), never stretched |
| Rotation | `rotate`, `add` | Difference of the two (`rotate`, `transform: rotate()`) |
| Opacity, colour, background | one `replace` plan | Only when they differ |
| Corner radius | `replace`; when the box scales, 12 + 1 keyframes of `rx / ry` | The written radius is divided by the moment's scale (Framer Motion's correction), so the corner on screen stays round and equal in both copies |

### Starting from what is on screen

A snapshot is the element as written (the runtime measures it with every animation set aside). What the scene's own animations leave on it when the transition starts — a keyed colour, rotation, translation or scale, a `data-to` state, a path move, an animated opacity — is laid over it before the pair is planned (`snapshotAt`): `planMagic` samples each scene's own plans (`sampleScene`, with the path offsets the caller measures) at the transition's start and end, and plans

- the arriving copy's move from the leaving copy *as it is drawn* at the start onto the arriving copy as drawn at its own start;
- the leaving copy's added move reckoned at the end, so that on top of what its keys still add it lands on the arriving copy;
- the shared appearance from the leaving copy's sampled look to the arriving copy's look at the end of the overlap.

Without this the move started from the written style: a keyed background jumped back to the written colour at the first frame (the `replace` plan wins over the key track), and a keyed rotation or translation was added on top of the move, so the two copies stood apart by the keyed amount. A key that keeps changing *during* the overlap is followed by the leaving copy only up to a straight line between its start and end values; the copies coincide exactly when the keys are still over the overlap, which is how a carried element is normally keyed. The sampled opacity replaces the written one only where an animation sets it (`sampleScene` reports 1 for an element nothing animates). The runtime, the model and the vector writers all go through the same `planMagic` with the same sampled plans: in the page `planMagicMoves` (`sandbox/src/magicSnapshot.ts`, shared by the player and the agreement test) plans each scene with `planScene` plus the in-plans of the magic move it arrived by, as `motionModelOf` does, and `motionModelOf` takes the layout options (`layout`, `vectorSampleOptions` for a capture) so a path's end is known.

`add` stacks the move on whatever the element already does (key tracks, a camera); `replace` touches the look only inside the transition: every `magic` plan has `fill: none` (`fillOf`), so it acts during the overlap and nowhere else. A spring easing (`magic 800ms snappy`) overshoots position and size like any spring.

## 4. Where it lives

- **Core** `motionMagic.ts` (pure): `matchMagic`, `snapshotOf` (inline styles: an absolutely placed px box, opacity, rotation, colours, radius, font size, text alignment), `planMagicPair`, `planMagic`; colour parsing and mixing as CSS does (sRGB, premultiplied alpha, channels rounded as Chrome writes them). `AnimPlan.kind` gains `magic`. `parseTransition` reads an optional easing after the duration; `checkScene` checks each word.
- **Model** `buildMotionModel` adds the plans to both scenes (snapshots from inline styles; geometry only for absolutely placed elements, the look always) and lists `magic` pairs on the leaving scene, for agent tools and the editor's marker. `sampleScene` gains the channels (`scaleY`, `color`, `background`, `radius`, `radiusY`).
- **Runtime** `sandbox/src/motion.ts`: after fonts load, every animation is set aside (`effect = null`), and `planMagicMoves` (`magicSnapshot.ts`) measures each pair element (layout box via `offsetWidth/Height` and the drawn centre, computed look), samples each scene's own plans with the measured path offsets, and calls the same `planMagic`; `playMagicMoves` turns the plans into paused animations on the one clock. The editor's single-scene stage does not show transitions, so it is untouched.

## 5. Verification

- Chrome agreement over a keyed carried element (`packages/sandbox/test/magicAgreement.test.ts`, part of `pnpm test`): two scenes played by `sceneAnim.ts` and `planMagicMoves`, a box with keyed background, rotation, translation and scale and a text with a `data-to` colour, carried by `magic 900ms`; at seven moments around and inside the overlap both copies' centres, widths, rotations and colours coincide and every value Chrome draws equals core's sampler on the model planned from the page's snapshots. Without the sampled start the copies stand 120 px apart at the first frame.
- Unit tests (`packages/core/test/motionMagic.test.ts`): matching (precedence, duplicates, entrance / exit, nesting), colours, snapshots, the plans (centre and edge alignment, text scale, appearance, alike pairs), corners, the sampler (fill none, the two copies coinciding mid-way), the model, and the fade fallback.
- Chrome agreement on the sample (headless Chromium 1243, 9 moments across both transitions, every element): translate within 0.003 px, scale 5e-6, rotate 5e-5°, radius 5e-5 px, opacity 1e-7, colours exact. Because the sample's elements are absolutely placed, this also shows that the model's inline-style geometry equals what the runtime measures.
- `check --snapshots` on the sample: no problems (render and seek check).

## 6. Open

- **Editor marker** (layer 04, implemented): the timeline's transition marker lists the pairs (core `magicPairsOf`, the same `matchMagic` on the scene element lists) and the notes on what is not carried; picking a pair selects its element in the arriving scene; the scene panel keeps an easing written after the duration (`withTransition`).
- Flow elements in the model have no geometry (only the browser knows their layout); an agent tool reading the model sees their look tweened but not their move.
- Text whose content differs crossfades between the two strings; per-character morphing is not attempted.
- A non-uniform scale on an element that also carries a static `transform: rotate()` skews it mid-way.
- Slides still present `magic` as a fade; the same core can serve the deck's presenter later.
