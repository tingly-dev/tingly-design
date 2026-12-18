# Motion, first class: what we borrow, the model, and the branch stack

Status: **已实施（第 01–06 层）** (springs and the CSS easing evaluator, the pure sampler and the piece model, §4; the choreography and state vocabulary of §4.3 with the Chrome-vs-sampler agreement test of §5; magic move, [motion-magic.md](./motion-magic.md); the editor controls of §6; the agent's read and write tools and the taste warnings of §7; vector export, §8 and [motion-vector-export.md](./motion-vector-export.md); the integration of §10, where the agent tools and the vector export learned the 02a vocabulary and magic move). This note sits on top of [motion.md](./motion.md) (the format), [motion-editing.md](./motion-editing.md) (the stage and the timeline), [motion-effects.md](./motion-effects.md), [motion-taste.md](./motion-taste.md), [motion-video-model.md](./motion-video-model.md) and [motion-postproduction.md](./motion-postproduction.md); read those for what exists. It does not change their decisions (format E: timing as attributes on the element, one clock, compiled to paused Web Animations); it fills the gaps between "a scene that plays itself" and a motion tool people and agents reach for first.

## 1. Where we stand

Already implemented and not redone here: the sixth kind, `data-in` / `data-out` presets with duration, start and easing, `data-keys` tracks on five properties, per-format overrides, the cover, speed, `sceneAnim.ts` shared by the stage and the player, the timeline with element bars and keyframe diamonds, MP4 / GIF / PNG / HTML export on two routes, seekable embeds and sixteen WebGL effects, deck-to-motion, `timing.json` and post-production.

What is missing, measured against the tools in §2:

| Gap | Today | Felt as |
|---|---|---|
| Physical motion | `spring` is one overshooting `cubic-bezier`; no bounce or stiffness to say | Everything moves on the same three curves; "make it bouncier" has no knob |
| Choreography | Automatic stagger in source order only; a group cannot say "children 80 ms apart" | Agents write ten `@start`s by hand and they drift when one moves |
| Change of state | A new state is a copy of the element fading in over the old (motion.md §11) | The commonest demo beat costs two elements and an exact overlay |
| Smart Animate / Magic Move | Implemented in layer 02b ([motion-magic.md](./motion-magic.md)); before it `magic` was a fade | — |
| Text | `type` clips the width; no caret, no erase, no per-word / per-line | Kinetic type, the staple of promo video, is weak |
| Paths | Cursor paths are measured pixel keys per format | Moving the button strands the cursor |
| A model to reason about | Only the browser knows what is on screen at `t` | An agent, a checker or a Lottie writer cannot ask "what is this element's opacity at 1.2 s" without Chrome |
| Agent surface | Agents edit attributes by hand; the CLI / MCP only check, look, export | No typed "retime this", "stagger these", "give this a spring" |
| Editor | No curve editor, no preset preview, no zoom, no motion path | Fine-tuning is typing tokens |
| Vector export | No Lottie, no animated SVG, no alpha WebM | Animated assets (motion.md §1 column 2) cannot leave as assets |

## 2. What we borrow, tool by tool

| Source | Idea taken | Idea left |
|---|---|---|
| **Claude Design motion** (`animations.jsx` `<Stage>`, `useTime()`, `<Sprite start end>`, named chapters; see motion.md §3.1) | Every frame a pure function of time; seek-and-capture export; chapters people can name in chat; the agent writes motion as source, not as a black box | React-as-source: our timing stays in attributes so a drag, a hand edit and Claude Code meet on the same characters |
| **SwiftUI / Apple** (`.spring(duration:bounce:)`, `.smooth` / `.snappy` / `.bouncy`) | A spring said by **perceived duration and bounce**, not stiffness and damping; three named springs as the default vocabulary | Velocity carried between interrupted gestures (we have no gestures in a video) |
| **Framer Motion / Motion One** | `spring` with stiffness / damping / mass as the expert form; `staggerChildren` / `stagger(0.1, {from: "center"})` on the parent; variants as named states; springs pre-sampled to CSS `linear()` (Motion One) so the compositor plays them | Layout animations driven by React re-renders (our "layout" change is a scene transition, §5.3) |
| **CSS / WAAPI** | `linear()` easing (any curve as points), paused animations on one clock, `composite: add` for stacking a camera move on an entrance | `@keyframes` blocks in `<style>` (outside the subset, timing split in two places) |
| **GSAP** | Stagger grammar (`each`, `from: start / center / end / edges / random-with-seed`), `SplitText` (chars / words / lines), timeline labels | Imperative timelines as the source; it stays available inside a seekable `<x-embed>` |
| **Figma Smart Animate / Keynote Magic Move** | Elements with the same identity in two frames are interpolated (position, size, rotation, opacity, colour) instead of cut | Matching by layer name alone: we match by `id`, then by `data-match`, never guess |
| **Rive / Lottie** | Lottie as an **export** of what the model already knows (transform and opacity tracks, shape layers, text as outlines); a "Lottie-safe" check that lists what cannot go | State machines and interactive runtimes (out of scope, motion.md §1) |
| **After Effects** | Graph editor per property (value and speed curves), motion paths drawn on the stage, easy-ease presets, markers | Precompositions, expressions, effects stacks: one level of scenes is enough |
| **Remotion / HyperFrames / Motion Canvas** | Deterministic seek, `data-start` / `data-duration` naming, agent skills per deliverable (`/product-launch-video`) | Code-only authoring |
| **Lottie Creator Motion Copilot / Jitter AI** | Text → editable keyframes, not text → pixels; the result lands in the same tracks a person edits | A model that writes an opaque JSON nobody can read |

The thread through all of them: **the agent's output is the same editable timing a person drags.** That is already format E's promise; the stack below gives it the vocabulary (springs, stagger, states, magic move, text splits, anchors), a pure model to reason with, typed tools to call, and exports for assets.

## 3. Principles for this effort

1. **Attributes stay the source.** Every new idea is one attribute or one token inside an existing one; no new file, no JSON timeline. A drag still writes one attribute.
2. **One planner, one sampler.** `planScene` decides what animates; the runtime plays its plans through WAAPI; the pure sampler (layer 01) evaluates the same plans with WAAPI's rules in plain TypeScript. Nothing else computes motion, so the stage, the player, the checker, the agent tools and the vector exports cannot disagree.
3. **AI does the work, the person stays in control**: every capability lands in the agent surface (skill, MCP tool, `open` facts) in the same layer it lands in the format, and in the editor as a concrete value a person can change.
4. **Back compatible.** Existing tokens keep their meaning (`spring` stays the old curve), existing projects render the same frames.

## 4. The motion data model

### 4.1 Layers of the model

```
attributes (scenes/*.html, motion.json)          ← the source people and agents edit
  │ parseAnim / parseKeys / parseTransition / easingOf      (core motion.ts, motionEase.ts)
  ▼
ScenePlan = AnimPlan[] + visible + issues                  (core planScene)
  │                                  │
  │ sandbox sceneAnim.ts             │ core motionSample.ts
  ▼                                  ▼
paused Web Animations on one clock   sampleScene(plan, t) → MotionValues per element
(stage, player, renderer)            samplePiece(model, t) → scenes on screen + values
                                     (checker, agent tools, Lottie / SVG writer, tests)
```

`MotionModel` (layer 01, `motionModel.ts`) is the piece resolved once: fps, total duration, and per scene its window on the timeline (start, end, transition), its plan and a light description of each element (index, tag, `id`, text, on-screen window, in / out specs, key tracks). It is plain data, JSON-serialisable, and is what the agent tools return (`outline`) and what the vector exports read.

### 4.2 Easing and springs (layer 01)

Easing tokens, one word without spaces, accepted wherever an easing is today (`data-in`, `data-out`, after a key in `data-keys`):

| Token | Meaning |
|---|---|
| `linear` `ease` `ease-in` `ease-out` `ease-in-out` `smooth` `snap` `spring` | Unchanged |
| `cubic-bezier(a,b,c,d)` `steps(n[,pos])` | Unchanged |
| `gentle` · `snappy` · `bouncy` | Named springs (SwiftUI's vocabulary): bounce 0, 0.15, 0.35 |
| `spring(b)` | A spring with bounce `b` (−1…1; 0 is critically damped, 0.3 a visible overshoot) over the animation's duration |
| `spring(k,c)` / `spring(k,c,m)` | The physical form: stiffness, damping, mass (Framer Motion's numbers) |

A spring is compiled to a CSS `linear()` easing (Motion One's approach): the damped oscillator is solved in closed form, sampled until it settles, and those points are stretched over the written duration. So the duration stays the one the timeline drags (a spring is "how it moves", not "how long"), WAAPI plays it on the compositor, and the sampler evaluates the same points. The bounce form maps like SwiftUI: stiffness `(2π/d)²`, damping `4π(1−b)/d` with `d` a 1 s reference, which only shapes the curve because it is stretched afterwards.

`easeAt(css, p)` evaluates any easing the planner emits (keywords, `cubic-bezier` by Newton/bisection, `steps` with every jump position, `linear()` points) so hand-stepped effects (`count`) and the sampler follow the browser exactly.

### 4.3 Vocabulary of layer 02a (implemented)

| Attribute / token | Borrowed from | Meaning |
|---|---|---|
| `data-stagger="80ms [from-center\|from-end\|from-edges] [@1s] [ease]"` on a parent | GSAP / Framer `staggerChildren` | Children whose `data-in` has no `@start` start this far apart, in that order (an easing spreads the same total unevenly). Nothing is written into the children |
| `data-split="chars\|words\|lines [each] [from-…]"` | GSAP SplitText | The element's entrance and exit play on each piece, `each` apart (30 / 80 / 150 ms) |
| `type caret`, `erase [caret]` | kinetic type | Type character by character (or by word with `data-split="words"`) with a caret that blinks while idle; `erase` is the exit that deletes from the end |
| `data-to="@2s [300ms] [ease]; text:Done; background:#16a34a \| @3s …"` | Framer variants, AE hold keys | Changes of state at a time: text (crossfaded half way when the step has a duration) and the key properties below |
| `data-path="[tip] #btn [600ms] [@1.4s] [ease], #cta …"` | AE motion paths, motion.md §11 | Moves onto other elements' centres (the element's centre, or its top-left corner with `tip`), measured after layout in each format |
| `data-keys` on `blur`, `radius`, `width`, `height`, `color`, `background` | AE / Smart Animate | More animatable properties; colours are hex or `rgb()` and move premultiplied in sRGB as CSS does |
| `data-transition="magic 600ms snappy"` really interpolating (**implemented**, [motion-magic.md](./motion-magic.md)) | Keynote Magic Move, Figma Smart Animate | Same `data-match` (or `id`) in both scenes: position, size, rotation, opacity, colours and radius tweened across the overlap; others fade |

All of them have a `data-<name>-<format>` override (`FORMAT_TIMING`). Parsing lives in `motionVocab.ts` (no import of `motion.ts`, so the two do not import each other; `EASING_CSS` / `easingOf` moved to `motionEase.ts` for the same reason); `planScene` turns them into plans.

Decisions and why:

- **Stagger base.** The group starts at the stagger's own `@`, else the parent's entrance start, else the next automatic slot; only in the last case are later automatic entrances pushed past its last child. So dragging the parent's start moves the group, and a stagger never shifts things outside it unless it took their slot. `SceneElement.parent` (an index into the same list) is what the planner groups by; every caller (`sceneElements`, `checkScene`, `sceneAnim.ts`) fills it.
- **Pieces in the plan, not as elements.** A split is `AnimPlan.pieces` (`by`, `each`, `from`, `count`, `caret`), not new indexes: the scene's element list stays the source's, so tids, selection and the timeline are untouched. Piece `i` starts `pieceDelays(plan)[i]`; the sampler returns `MotionValues.parts`. Both sides count pieces with the same `splitWords` / `graphemes` (white space is never a piece; graphemes by `Intl.Segmenter`). Lines need layout: the plan's `count` is null, the runtime groups word spans by `offsetTop`, and the sampler takes a line count from its caller (`SampleOptions.lines`).
- **Typing.** With pieces, `type` gives each piece `steps(1, end)` over `duration / count`, so piece `i` appears at the end of its step exactly as the old `steps(n, end)` clip revealed it; without caret or split the old clip is kept (back compatible). The caret is not a Web Animation: `caretAt` (core) says where it stands and whether it is lit, and the runtime moves one zero-width inline (holding an absolutely placed bar) after that piece. It never takes room and goes back to a fixed place when off, so a frame never depends on the frame before (the seek check found exactly that).
- **The runtime keeps the renderer's text node.** Splitting empties the leaf's own text node and appends spans after it; `clear()` removes them and restores the text only if nobody wrote new text meanwhile, so React (the stage) still owns its node.
- **`data-to`** compiles per step into a `to` plan carrying the text (its crossfade is one keyframe `opacity: 0` at offset 0.5 with `fill: none`, so it never holds over a later exit), one additive plan of transform deltas (so steps stack like keys) and one replacing plan whose first keyframe is what the previous step or the element's inline style left; a colour nobody knows is left implicit and the browser moves from what is drawn (the sampler then reports only the arrival). Fill is `forwards`, so nothing shows before its time.
- **`data-path`** is a `path` plan with stop targets and times; positions are resolved by whoever plays it (`pathPlans(plan, resolve)`): the runtime measures layout boxes with `offsetLeft/Top` (transforms ignored), the sampler takes offsets through `SampleOptions.path`. A missing target (also when `data-only` leaves it out of a format) is a check error. The first move waits for the entrance unless it says `@`; moves may not overlap each other. Targets are measured once per plan: a target's own animation, or a size change by key tracks, is not followed.
- **Additive vs replacing.** `x y scale rotate` add (as before); `opacity blur radius width height color background` replace. The sampler applies these rules per channel and implements Web Animations' property-specific keyframes, computed offsets and implicit start / end keyframes from the underlying value.

## 5. Runtime and playback

- **Browser runtime** (sandbox): unchanged contract. Springs need no runtime code (`linear()` goes straight into `el.animate`). Layer 02a added the plan kinds `to` and `path` and the `pieces` of a split plan, which `sceneAnim.ts` applies and the sampler follows (§4.3); 02b added `magic` (motion-magic.md).
- **Pure player** (core, layer 01): `sampleScene` emulates WAAPI's model for the plans: effects in creation order, fill modes (`both` / `forwards`), `replace` vs `add` composites per property (translate adds, scale multiplies, rotate adds, opacity / filter / clip replace), keyframe offsets with per-segment easing. `samplePiece` places scenes with `motionTimeline` and returns which scenes are on screen at `t` (two during a transition, with its progress).
- **Measured agreement** (layer 01): a `bouncy` `pop` entrance, `snappy` x/y keys, a `gentle` rotate track and an `ease-in` exit, sampled at 13 moments in headless Chromium 1243 against `sampleScene`, agree within 0.001 px / 0.0001 in opacity, once opacity is clamped to 0…1 as CSS clamps it (a spring overshoots the number, never the screen).
- **Magic agreement** (`packages/sandbox/test/magicAgreement.test.ts`): a magic move over elements whose keys and state changes have moved them before the overlap, played by the player's own `planMagicMoves` and checked against the sampler and for the two copies coinciding ([motion-magic.md](./motion-magic.md)).
- **Agreement test** (`packages/sandbox/test/agreement.test.ts`, part of `pnpm test`): the real `sceneAnim.ts`, bundled with esbuild, plays a scene with every word of §4.3 in headless Chromium; at 18 moments and once landed, every element's computed opacity, `translate` / `scale` / `rotate` (read individually: `transform` reads `none` when only those are animated), blur, colours, radius, width, text, each piece and the caret must match `sampleScene` within 0.5 px / 0.005 / 1.5 per colour channel, and the path must land on its target. It uses `CHROME` / `DC_CHROME` or Playwright's browsers folder (headless shell first) and skips with a note when there is none; a full Chrome aborts under a very long TMPDIR. Removing one keyframe-easing rule from the sampler makes it fail, so it is a real check. What it cannot see: code both players share (`caretAt`, `pieceDelays`, `textAt`) is checked by the unit tests instead.

## 6. Editor (layer 04, implemented)

All in the existing timeline, the Animation section and the multi-selection inspector (motion-editing.md), as concrete values. Each control reads one attribute and writes the same attribute through the edit queue, so a drag, a typed value and Claude Code meet on the same characters. The pure parts are core's `motionEditor.ts` (`curvePoints`, `bounceOf` / `bounceToken`, `staggerPlan`, `withTransition`, `magicPairsOf`, `withPathKeyMoved`, unit-tested); `pnpm e2e motion_editor` drives each control in English and Chinese.

- **Curve editor** (`EaseCurve.tsx`): the easing of an entrance or an exit, and of a transition in the scene panel, opens from its token as a small graph drawn from `easeAt` (so it is exactly what plays; an overshoot widens the box instead of leaving it), with the common curves as chips (`linear`, `ease-out`, `ease-in-out`, `smooth`, `gentle`, `snappy`, `bouncy`). On a spring a handle sits at the curve's peak; dragging it up raises the bounce (100 px spans 0…0.8, the most the handle writes: beyond it a spring rings longer than an entrance lasts) and writes `spring(0.42)`, or the named spring when it lands exactly on one; a bounce field takes a typed value. The same component draws read-only without an `onChange`.
- **Preset preview** (`Presets.tsx`): the entrance / exit preset is a button that opens a grid of presets. Pointing at one (or focusing it with the keyboard) sends `motionPreview` to the stage: the runtime swaps that element's attribute in its DOM only, replans the scene and loops the element from just before its start through the preset's length while every other element stands landed; leaving the grid restores the attribute and the frame. Nothing is written until a click. The store holds the one preview (`motionPreview`), so only the stage drawing that file plays it.
- **Stagger from multi-select** (`MotionStagger` in the "N selected" inspector): a gap and one button. When the selected elements share a parent and are all of its children that enter, the parent gets `data-stagger="<gap> @<first start>"` (no `@` when the parent enters itself, so the group follows the parent) and the children's own `@start`s are dropped, keeping an existing stagger's order and easing; otherwise each gets an explicit `@start`, the first keeping its current start. An element without an entrance gets the preset the others use. One edit, one undo step. The element rows now place automatic entrances where `planScene` puts them, so a staggered group's bars stand where they play.
- **Timeline zoom**: "Zoom to scene" makes the axis span the clip of the scene under the playhead (its start to where the next scene takes over); the ruler labels down to 0.1 s, the clips outside are clipped, element bars, key diamonds, the cover pin, the scene edge and the scrubber all use the same window. The choice is remembered by the browser (`dc.motionZoom`).
- **Motion path** (`sandbox/src/runtime/motionPath.ts`): with one element selected on the stage, its `x` / `y` key tracks and `data-path` moves are sampled with `sampleScene` over the element's own key and path plans (an entrance's rise is how it arrives, not where it goes) and drawn over the stage: a dashed line, a ring on each path stop, a dot at the playhead and a diamond per `x` / `y` key time. Dragging a diamond posts `pathKey`, and the editor moves that key on both axes (`withPathKeyMoved`; a missing axis is started at the other axis's key times so the path keeps its shape). `MotionStageInfo.pathEditable` false draws it without handles. The layer is left out of exports like the selection overlay.
- **Transition marker** (`TransitionMarker.tsx`): every non-cut transition gets a marker over the overlap where both scenes are on screen. A magic move shows how many elements it carries; opening it lists the pairs (`data-match` / `id`, with each side's tag), the elements it cannot carry and why (the checker's own notes), and picking a pair selects that element in the arriving scene. "Edit this transition" opens the scene panel, whose kind / length fields now keep an easing written after the duration (`withTransition`).

Left open: the curve of a key-track segment (keys carry an easing token per segment; the graph could edit it the same way), `cubic-bezier` handles, previewing a key track or a `data-to` step, a motion path for a `data-path` element measured after its targets move, and the editor's view of split pieces and state changes (§11).

## 7. AI authoring surface (layer 03, implemented)

The agent already edits the files; what it lacked was a model to read and typed operations that cannot produce a bad attribute.

- **Read**: `outlineMotion(files, format?)` (core `motionModel.ts`) is the `MotionModel` without its compiled plans (a spring is 48 numbers): scenes with their windows and each element's index, tag, `id`, cut-short text, on-screen window, and its timing written back as the attribute would write it (`in: "rise 600ms @400ms snappy"`, and `stagger`, `split`, `states` for `data-to`, `path` through `motionVocab.ts`'s `formatStagger` / `formatSplit` / `formatTo` / `formatPath`), so what an agent reads is what it passes back. A staggered child names its `parent`; a scene that leaves by magic move lists its pairs (`{key, by, from, to}`, element indexes in both scenes). Elements with nothing to say (no id, text or timing) are left out, the section and a staggered parent always stay. `sampleMotion(files, times, {format, only})` plays `samplePiece` at each time and keeps only the values off rest plus a `visible` flag (inside its window, not transparent, not wholly clipped); colours, radius, size, `scaleY`, a state's text and the caret come through when set, and a split element reports `pieces: {shown, of}` instead of every piece. Path moves need layout (`SampleOptions.path`), which a file-only reader does not have: they are left out of `sample`, and the outline still names them. Served as `tingly-design motion outline|sample <p>` and the MCP tools `motion_outline` / `motion_sample` (read-only hints); a delegated motion run may call the two through its launcher (`node tingly-design.mjs motion outline|sample`).
- **Write**: `editMotion(files, ops)` (core `motionEdit.ts`) applies `setEntrance`, `setExit`, `setKeys`, `retime`, `stagger`, `setStagger`, `setSplit`, `setStates`, `setPath`, `setEasing`, `setTransition`, `setSceneDuration` in order, each on what the last wrote, and returns the changed files, one change record per attribute (file, tid, element, before, after) and the planner's issues for each changed scene. It edits start tags only (`editTag`), so tids and everything else in the file stay put; a value that says the same as before in other units (`@0.4s` vs `@400ms`) is not rewritten. All or nothing: the first bad op returns `{op, code, params}` and no file. Decisions worth keeping:
  - An element is its `id` or its outline index (0 is the section, the camera); a duplicated id is an error, not a guess.
  - Numbers are milliseconds; strings take the attribute's units. New values are written in `formatTime`'s canonical units.
  - A new preset keeps the start, and the duration / easing only when they were not the old preset's defaults.
  - `retime` writes out an automatic entrance start (it depends on the elements before it); an exit with no start stays tied to the scene's end. Without targets it retimes the whole scene and, when scaling, its duration. State changes, path moves and a split's gap move with their element. A staggered child keeps its automatic start and its group moves instead: the parent's `data-stagger` gets its gap scaled and its `@` mapped (written out from the planned first start when the group took the next slot or followed a parent that stays put), once per parent, even when only one child is named — the alternative, an explicit `@start` on that child, would pull it out of the group and reorder the rest.
  - `stagger` says it the way the editor's multi-select does (§6): when the targets are all the entering children of one parent and are listed in source order, the parent gets `data-stagger` (no `@` when the parent's own entrance starts the group) and the children lose their `@start`; otherwise, or with `explicit: true`, each target gets an explicit `@start` in the order given. `from` takes start / end / center / edges. `setStagger` edits a parent's attribute field by field.
  - `setSplit`, `setStates` and `setPath` take fields or the whole attribute as text (`value`); either way what is written must read back through the parser (`setStates` re-parses its own output, so a colour, a number and the order are checked once). A split or a text change on an element that holds other elements is `notLeaf`; a path stop naming an id the scene (in that format) does not have is `noTarget`.
  - `setEasing` reaches `in`, `out`, `keys`, `to` and `path` (`all` is every one); `setTransition` goes through the editor's `withTransition`, so a kind change keeps the duration and easing already written and `easing: null` drops it.
  - Elements are compared by tid, not by object: each target is resolved from its own parse of the file.
  - `format` on an op writes that format's override (`data-in-<format>`) instead of the shared value.
  - `setEntrance` / `setExit` take `caret` (`true` writes `type caret` / `erase caret`, `false` drops it; `"preset": "type caret"` says the same, as the outline writes it). A caret on another preset is `badCaret`, on an element holding other elements `notLeaf`; a preset change keeps the caret only onto a preset that types; `erase` is offered only as an exit.
  - Errors are codes; the server words them (`cli.motionEdit.<code>`, en and zh).
- **Where edits are written**: `POST /api/projects/:p/motion/edit` (`routes/motion.ts`, `applyMotionEdit`) reads the scene files, runs `editMotion` under the project lock, writes through `writeAtomic`, publishes the file events and records one change-log entry per file (actor `external`). It answers 409 while the editor's Claude Code works on the project (`activeDelegates`). `motion_edit` and `tingly-design motion edit --ops` go through that route when an editor runs on the projects folder, in process inside the server, and with no editor the command line writes the files itself. The editor's prompt bar does not get the tool: a delegated run edits the attributes directly and confirms with outline and sample (§11).
- **Taste**: `planScene` adds three warnings (core `TASTE`): an entrance under 100 ms or over 2 s (`slam`, `type`, `count` and an instant ≤ 40 ms cut excepted), more than four entrances *starting* within one 100 ms beat, and text on a spring whose bounce (`springBounceOf`: named value, `spring(b)`, or `1 − ζ` of the physical form) is over 0.5. Overlapping entrances are not counted: the automatic stagger overlaps them by design; calibrated to zero new warnings on the sample projects and the starter ([motion-taste.md](./motion-taste.md)).
- **Skill and system prompt**: the motion skill gains the rhythm table, the taste warnings and the three commands with every op's fields; `MOTION_SYSTEM` gets a taste line, and a delegated motion run is told how to call outline and sample.
- **Tests**: core `motionEdit.test.ts` (each op source in → source out, refusals, taste rules, outline and sample), server `motionTools.test.ts` (MCP tools, the route, the command line, en and zh errors, the refusal while a run works), the launcher in `agentWorkspace.test.ts`, and the `motion-bounce` eval ("make the title bounce in and stagger the cards"), scored through `motion outline`.

## 8. Export (layer 05, implemented: [motion-vector-export.md](./motion-vector-export.md))

| Output | From | Notes |
|---|---|---|
| **Lottie JSON / dotLottie** | `MotionModel` + `sampleScene` over a capture the runtime measures | Every frame baked, so springs, staggers, paths and magic moves come out right by construction; a plain box is a vector rectangle that follows its fill, corner and size; anything else is a picture of what it paints (a split element one per piece, a `data-to` text one per text); the Lottie-safe check lists what changes on the way |
| **Animated SVG** | Same capture and frames | CSS keyframes over the whole piece, one nested group per layer |
| **WebM with alpha** | Existing frame pipeline with a transparent background | For overlays in an NLE |
| MP4 / GIF / HTML / PNG | Unchanged | Springs and new kinds come for free through the runtime |

The 02a vocabulary and magic move reach the vector files through the capture, not through new writer code per word: the runtime plans the model from the page's own element list (read before it splits text), records the magic snapshots it measures and the path offsets and line counts only layout knows, and the writers rebuild the same model and sample it with those options (`vectorModel`, `vectorSampleOptions`). What a picture cannot follow — a colour, corner or size on text or an image, the caret — is a warning of the check.

## 9. Testing approach

- **Unit (core)**: easing evaluator against reference values; spring curves (start 0, end 1, overshoot ∝ bounce, monotone for bounce ≤ 0); token round trips through `formatAnim` / `formatKeys`; sampler against hand-computed frames for every preset, fills, composites, x/y folding, camera keys; piece sampling across transitions; every new vocabulary item gets a sampler test in the layer that adds it.
- **Agreement**: `packages/sandbox/test/agreement.test.ts` (§5) holds the runtime and the sampler together on a scene using every 02a word; a later layer that adds vocabulary adds it to that scene.
- **Agent ops**: each `motion_edit` op is a pure function over source text, tested by source in / source out; an eval case in `evals/` ("make the title bounce in and stagger the cards") scores the tool route.
- **Editor / export e2e**: `pnpm e2e motion` extended per layer; vector exports checked by parsing the output (Lottie schema, frame count, a few sampled values) rather than by eye.
- Always: `pnpm test`, `pnpm typecheck`, `pnpm knip`, `pnpm depcheck` per layer; existing motion samples render the same frames (no new `check --snapshots` warnings).

## 10. The branch stack

All branches are local (no push, no PR, no merge into main until the owner says so). A layer is reviewable alone: its diff against its base is the change.

| # | Branch | Base | Scope | Acceptance | Parallel |
|---|---|---|---|---|---|
| 01 | `motion/01-foundation` | `main` (b1100f98) | `motionEase.ts` (springs → `linear()`, `easeAt`), `motionSample.ts` (pure WAAPI-semantics player), `motionModel.ts` (`MotionModel`, `samplePiece`), easing tokens wired into `easingOf` / `easingTokenOf` / `easeProgress`, skill lines for the new tokens | Unit tests for all of §9's first bullet; `pnpm test` and `pnpm typecheck` pass; old tokens unchanged | — |
| 02a ✓ | `motion/02a-vocabulary` | 01 | `data-stagger`, `type caret` / `erase` / `data-split`, `data-to`, `data-path`, more `data-keys` properties; planner + `sceneAnim.ts` + sampler rule + skill + checker for each | Each item: parser tests, sampler tests, a scene in a sample project using it, `check --snapshots` clean; Chrome-vs-sampler agreement test | with 02b, 03, 05 |
| 02b ✓ | `motion/02b-magic-move` | 01 | Real `magic` transition: identity matching (`id`, `data-match`), a `magic` plan kind over the transition overlap, sampler rule, editor marker shows pairs | Unit tests for matching and interpolation; sample scene pair; seek check clean; fade fallback for unmatched elements | with 02a, 03, 05 |
| 03 ✓ | `motion/03-ai-tools` | 01 | `motion outline` / `sample` / `edit` in `commands.ts` (CLI + MCP), pure edit ops in core, taste warnings, skill + `delegate.ts` prompt (implemented, §7) | Op tests source-in/source-out; CLI and MCP tool tests; an `evals/` case; ops reject bad input with i18n'd errors | with 02a, 02b, 05 |
| 04 ✓ | `motion/04-editor` | 02a (+ 02b merged) | Curve / spring editor, preset hover preview, stagger from multi-select, timeline zoom, motion path overlay, magic-pair marker (needs 02b merged into the stack top) | e2e in `motion` suite; screenshots light, both languages; UI canvas board redrawn; i18n keys en + zh | after 02a (and 02b for the marker) |
| 05 ✓ | `motion/05-vector-export` | 01 | Lottie JSON / dotLottie and animated SVG from `MotionModel`, Lottie-safe check, FileMenu + `KIND_CLI` items, WebM alpha | Parsed-output tests (schema, frames, sampled values), CLI export test, matrix / coverage updated | with 02a, 02b, 03 |
| 06 ✓ | `motion/06-integration` | 04 (which carries 02a and 02b), with 03 and 05 merged | Merge the layers, make the 03 ops and outline / sample and the 05 exports and check speak the 02a vocabulary and magic move, docs (en + zh), `CLAUDE.md`, the skill, `pnpm e2e motion_flow` (authoring by MCP and the command line → editing → playback → export) | All checks green on the combined branch | last |

A later layer that adds vocabulary adds it to the agreement scene (§5), to `motionEdit.ts` / the outline when an agent should write or read it, and to the vector capture when layout has something to say about it.

## 11. Continuity: one shot instead of a slideshow (layer 08)

Status: **已实施** on `motion/08-continuous` (beats, relative times, the camera, in-scene morph, origins, clip keys, held key tracks, a caret that goes out, the continuity warnings, the agent surface and the editor's beat markers); §11.6 lists what is left. The proof piece is `projects/tingly-design-one-sentence`: one 21 s shot in which a typed sentence becomes a poster, the poster a campaign set, and a second sentence turns the set to night, told with beats, references, the camera, morphs and a screen layer instead of absolute times and hand-keyed moves.

### 11.1 The problem

A piece made with layers 01–06 by an agent reads like a deck: a scene per idea, everything enters, holds, leaves, a fade or push, the next scene starts from nothing. Each scene is good motion; the piece is a slideshow. The vocabulary already holds most of what continuity needs (`data-to` keeps one element alive through changes of state, magic move carries elements across a boundary), but nothing makes one shot the *natural* way to write: the only structure a piece has is the scene, every time is an absolute number (so one late element means retyping every start after it), and there is no camera that can travel over a layout larger than the frame.

### 11.2 What the references do

| Source | How it keeps continuity | Taken |
|---|---|---|
| **After Effects** | One comp with layer markers; a camera layer (or a null parented to everything) that pans, pushes and frames a point of interest; layers persist and are keyed through states | A **camera** that frames an element (point of interest) or the whole frame, keyed in time; **markers** as named beats |
| **GSAP timelines** | Labels (`"reveal"`) and the position parameter: `"reveal+=0.2"`, `"<"` (with the previous), `">"` (after it), `"-=0.1"` (overlap) | **Relative times**: `@reveal+200ms`, `@#title` (with it), `@#title.end-100ms` (overlapping its landing), `@#title.out` (as it starts to leave) |
| **Claude Design motion** | One `<Stage>` with `useTime()`, named chapters inside one clock rather than separate slides | Beats are chapters inside a scene; the scene stays the unit only where a real cut is wanted |
| **Rive** | One artboard, a state machine moving the same objects between states | Persistent elements: `data-to` (already there) is the state change; the skill now leads with it |
| **Framer Motion `layout` / `layoutId`** | The same element animates to its new layout; a shared id morphs one element into another place | Within a scene, `data-to`'s `morph:#id` takes an element onto another element's box and look (measured, like a path); across a boundary, magic move |
| **Apple keynote product films** | One continuous camera move over a product, type arriving in rhythm with it, nothing cut until the chapter ends | The demo's shape: one sentence, one surface, a camera that travels, two or three beats |

What none of them do, and we do not either: a timeline per object with its own clock (Rive's nested artboards, AE precomps). One clock per scene stays.

### 11.3 Vocabulary

| Attribute / token | Where | Meaning |
|---|---|---|
| `data-beats="hook 0, turn 2.4s, payoff 6s"` | the `<section>` | Named moments of the scene, its story structure. `end` is predefined (the scene's end). The timeline draws them on the ruler; dragging one moves everything anchored to it |
| `@<beat>[±time]` | wherever a start is written (`data-in`, `data-out`, a `data-to` step, a `data-path` stop, `data-stagger`, a key in `data-keys`, a camera shot) | At that beat, plus or minus an offset (the offset needs its unit: `@turn-200ms`, `@payoff+1s`) |
| `@#id[.end\|.out][±time]` | the same places | Relative to another element: `#id` when its entrance starts (with it), `#id.end` when it has landed (after it), `#id.out` when its exit starts (a hand-over). An element with no entrance counts as there from 0; with no exit, as leaving at the scene's end |
| `data-camera="all, #chart fit 1200ms @turn gentle, all 0.9 @end-1.5s"` | the `<section>` | Shots, in order: each frames an element (`#id`, its centre; `fit` zooms until its box fills 80 % of the frame, a number is a zoom factor) or the whole frame (`all`), moving from the shot before over its duration (the first shot holds from 0 unless it says otherwise). Measured after layout, so each format reframes itself |
| `data-to="@build 1.2s gentle; morph:#poster"` | any element | Take on another element's place (its layout box's top-left), size, corner radius and colours (from the target's inline style) over the step; the target is usually an invisible placeholder (`opacity:0`). Place and size then belong to the morph: that step and later ones may not set `x y scale rotate width height` |
| `data-origin="center"` (`top-left` default, edges, corners) | any element | Where `width` / `height` keys and `data-to` sizes grow from (the planner adds a translate of the growth's share, so the layout's top-left growth looks anchored there) and where a `clip` key reveals from |
| `data-keys="clip: 100@turn 0@turn+600ms"` | any element | A reveal: the percentage hidden, as an `inset()` placed by the origin (from the left without one) |
| `type caret@#words.end+700ms` | `data-in` | The caret goes out then, instead of blinking until the element leaves |

Two older rules changed with this layer, because the one-shot demo's author had to work around both: a replacing key track (`opacity`, `blur`, `radius`, `width`, `height`, colours, `clip`) now **holds its first key from the start of the scene** (WAAPI fill `both`, `AnimPlan.hold`) unless the element's own entrance or exit animates that property, where the track still waits for its first key so it cannot override the entrance; and size growth has an origin. Pieces that relied on a replacing track showing the written style before its first key draw differently; none of the sample projects did.

Decisions and why:

- **Relative times are resolved before planning, as text.** `resolveRefs` (core `motion.ts`) reads every timing attribute of the scene, computes each referenced moment (beats; entrance starts with the automatic slots and staggers as `planScene` places them; landings with pieces counted; exits), and hands `planScene` the attributes with every reference replaced by milliseconds. Nothing downstream changes: the runtime, the sampler, the checker, the vector exports and the editor's lanes all see numbers, so they cannot disagree. Entrances that wait for other entrances are solved by fixed-point iteration (a stagger group whose parent waits for something moves with it); a reference that waits for itself is an error and the start falls back to automatic.
- **The parsers keep the reference.** `parseAnim` (`at`), `parseTo` (`atRef`), `parsePath` (`startRef`), `parseStagger` (`startRef`), `parseKeys` (`ref`) and `parseCamera` read a reference without resolving it, and every formatter writes it back, so what an agent reads (`motion outline`) and passes back (`motion edit`) keeps the anchor. An edit that moves an anchored time keeps the anchor and changes its offset.
- **Offsets carry a unit.** `@scene-2` is a beat named `scene-2`; `@scene-2s` is two seconds before the beat `scene`.
- **The camera is the section's transform, aimed by layout.** A shot becomes additive `translate` / `scale` steps on the section (as `data-to` steps stack), around the frame's centre: to centre point `C` at zoom `Z`, the section moves by `Z·(F − C)` and scales by `Z`. Targets are measured like path stops (`layoutBox`, transforms ignored; an element with no offsets, such as an `<svg>`, is measured from its nearest HTML ancestor's box plus its client rect, divided by the scale on that ancestor) by whoever plays it: the runtime from the page, the sampler through `SampleOptions.camera`, the vector capture records them. `data-keys` on the section (the older camera) still adds on top.
- **A world larger than the frame.** A section with `data-camera` does not clip (`overflow: visible`, the scene's host clips at the frame) and the host is painted with the section's background colour, so what the camera reveals beyond the section's box is the same surface. A gradient or picture background ends at the box: give it to a large child instead.
- **Morph is measured, not guessed.** A `morph` step is a `to` plan carrying `MorphPlan` (target index, what the steps before left, the target's look); `morphPlans(plan, box)` turns it into one additive move and one replacing size/look change once boxes are known. The runtime measures every box the camera and morphs need before it creates any animation, so a key track that changes a size (the pill growing from its centre in the demo) cannot skew the measurement. A morphing element in a moving parent inherits the parent's motion; keep the parent still or morph a sibling.
- **Why not a separate camera element or a world wrapper.** A wrapper would change the element list every tid, selection and plan index relies on, and the section's own flex layout would need copying onto it. The section already is the camera (`data-keys`), so the aim is added to it.

### 11.4 Taste for continuity

Two warnings join `TASTE` (worded as "may", never errors):

- **Hard cuts** (piece level, `motion` check and `outline`): more than `TASTE.maxCuts` (2) scene changes that carry nothing (any transition but `magic`). The message points at beats, the camera and `data-to`.
- **A slide change inside a scene** (`planScene`): at least `TASTE.relayCount` (3) exits ending within one `TASTE.relayMs` (400 ms) window and as many entrances starting within the 800 ms after it: everything leaves and something new arrives, the deck pattern without a scene boundary. Let one element carry across with `data-to`, or move the camera.

The motion skill and `MOTION_SYSTEM` now open with continuity: storyboard one sentence first, one scene by default, beats for structure, relative times instead of absolute ones, `data-to` for an element that changes, the camera for a change of place, scene cuts only for a real change of place or time.

### 11.5 Surfaces

- **Agent**: `motion outline` lists each scene's `beats` and the section's `camera` (as written) and reports the piece's hard cuts; `motion edit` gains `setBeats` (`{beats: [{name, at}] | null}` or `{value}`) and `setCamera` (`{shots: [{target, zoom?, duration?, start?, easing?}] | null}` or `{value}`); every start field accepts a reference string (`"@turn+200ms"`, `"#title.end"`); `retime` keeps references and shifts their offsets (and, for a whole scene, moves the beats).
- **Editor**: the timeline draws each scene's beats as named markers over its clip (`BeatMarkers.tsx`); a click goes there, dragging one (or the arrow keys) rewrites `data-beats` in one undo step, so everything anchored to it moves. The scene panel shows `data-beats` and `data-camera` as editable values. The stage plays all of it through `sceneAnim.ts`.
- **Exports**: MP4 / GIF / HTML play the runtime. The vector capture records the camera's target boxes, so Lottie and SVG bake the camera; what lies beyond the section's box shows the piece's background there (a `camera` warning of the Lottie-safe check).
- **Agreement** (`packages/sandbox/test/continuityAgreement.test.ts`): a Chrome scene with beats, every kind of reference, a camera (an element shot, a `fit` shot, `all` below 1), a morph, sizes round a centre origin, `clip` keys from two origins, a held opacity track and a caret that goes out; at 19 moments every element's computed opacity, translate, scale, background, radius, width, height, the four clip insets, text and caret must match `sampleScene` given the boxes the page measured, the host is painted in the section's colour, and the morph lands on its target. What it cannot see is code both players share (`cameraPlans`, `morphPlans`, `fillOf`); the unit tests (`motionContinuity.test.ts`) pin those.

### 11.6 Open

- A text morph that keeps the shared letters (today a text change crossfades through nothing).
- The vector capture measures camera and morph boxes from the page as it stands when the capture runs; a size key active at that moment skews them (the runtime measures before animating). Lottie draws a `clip` from the left only (a warning).
- Camera shots as markers on the timeline, and the camera's path drawn on the stage.
- `motion sample` leaves the camera and morphs out (they need layout), like paths.
- Camera roll (rotation) and depth (parallax by layer): the shot grammar has room for both.
- Dragging a camera shot on the stage, as path keys drag.

### 11.7 The screen layer

Status: **已实施**.

Under a camera everything in the section is the world: it moves and zooms. Some things belong to the lens instead — film grain and a vignette over the whole frame, an ambient glow, a caption or HUD text. Without a way to say so, authors oversized the grain embed so a zoom-out never showed its edge and anchored glows in the world.

`data-screen` on a **child of the section** keeps that element where it stands on screen while the section's transform (the camera and any section `data-keys`) changes. Its own entrance, exit, keys, states and path still play on top.

Options weighed:

- **Move the element out of the section at run time** (into the scene's host). Simple for the browser, but the editor's stage is React's DOM, the vector capture rasterizes the section only, the element's stacking and flow change, and the planner's element list would no longer be the page's.
- **Apply the camera to every other child instead of the section.** A child's own moves would then be scaled about the wrong point; nothing short of a wrapper (rejected in §11.3) makes it exact.
- **A counter-transform on the screen element (chosen).** The section maps a point p to F + T + A·(p − F) (F the frame's centre, T its translate, A its rotation and scale); the element adds A⁻¹ on top of its own transform and the move that puts its own centre back where it would be with no section transform (`screenCounter` in `motionSample.ts`). It is not a WAAPI keyframe track (1/scale of an eased scale is not an eased value), so the planner emits a `screen` plan with no keyframes, the sampler applies the counter last for that element from the section's and the element's own sampled values and the boxes, and the runtime creates one additive animation per screen element after all the others and sets its single keyframe at every `setTime` from the same sampler (fed only the section's and the screen elements' plans). Exact for a uniform section scale (the camera's); a section scaled unevenly and turned at once is approximate.

Consequences: a screen element turns round its own centre (write no `transform-origin` on it); it needs the boxes (`SampleOptions.box`), so `motion sample` without layout leaves it as it is, like the camera; the vector capture measures its box and every screen element becomes a layer, parented to the section like any other, so Lottie and SVG bake the counter with the camera. The writers keep a scale key until the layer's edge is within the export's tolerance in px (a scale error moves an edge by the error times its distance from the centre), so a counter-scaled full-frame layer does not drift between kept keys. Only a direct child takes it: a deeper element moves with parents the camera moves. The checker refuses it elsewhere (`data-screen goes on a child of the section`); `motion outline` lists `screen: true`, `motion edit` has `setScreen`, and the element panel has an "On screen" box. `packages/sandbox/test/screenAgreement.test.ts` plays a camera with a turning section in Chrome and checks the sampler's values and that every screen element's box on screen equals its box with no camera at all.

### 11.8 A sought frame is drawn whole

`check --snapshots` seeks frames forwards and back and compares them byte for byte. On a camera piece a frame came out up to 11/255 different depending on what was shown before: nothing read the clock; Chrome, under a scaled layer (the camera, a section or element scale), re-rasters only the part that changed and keeps the rest from the previous frame, and a blurred box-shadow clipped to that part rasters a little differently from the same frame drawn whole. It needs a scale, a blurred shadow and a paint change (the pill's width) together (`packages/sandbox/test/seekRaster.test.ts`).

The player's `seek` therefore takes each on-screen section out of layout for a moment (`display: none`, a forced layout, back), which gives it new layers rastered whole. Weighed: `will-change: transform` makes it steady by freezing the raster scale, which blurs every zoomed frame (up to 227/255 off a fresh draw); loosening the seek check's tolerance would hide real nondeterminism of the same size. The redraw costs nothing measurable on a render (the camera re-rasters whole frames anyway) and runs only on `seek` (renders, exports, the check), not on live playback or the editor's stage, which stay as fast as before and may differ by those few levels.

## 12. Open

- 02a leaves for later: lines measured once per plan (a font that loads afterwards can regroup them only on the next plan), `data-split` on an element with inline children, paths following a moving target, and the editor's view of pieces, states and paths (layer 04).

- Whether the named springs should replace `spring`'s old curve in a future format version (kept for compatibility now).
- Whether `motion_edit` should also be offered to the editor's prompt bar as structured actions, or the agent keeps writing attributes directly and the tool is for external agents only.
- Lottie text: glyph outlines (opentype.js, a new dependency) or Lottie's text layer with a font reference.
- Vector export of a line piece scales and rotates the line as one picture round its own centre, while the page moves each word span round its own; translate and opacity agree, a `pop` by lines does not quite. A colour change on text could take a picture per sampled colour; left as a warning.
- `motion sample` could take path offsets from a running editor (the stage knows the layout) instead of leaving paths out.

