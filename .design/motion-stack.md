# Motion, first class: what we borrow, the model, and the branch stack

Status: **方案 + 第 01、03 层已实施** (springs and the CSS easing evaluator, the pure sampler and the piece model, §4; the agent's read and write tools and the taste warnings, §7). Layers 02, 04 and 05 are proposals. This note sits on top of [motion.md](./motion.md) (the format), [motion-editing.md](./motion-editing.md) (the stage and the timeline), [motion-effects.md](./motion-effects.md), [motion-taste.md](./motion-taste.md), [motion-video-model.md](./motion-video-model.md) and [motion-postproduction.md](./motion-postproduction.md); read those for what exists. It does not change their decisions (format E: timing as attributes on the element, one clock, compiled to paused Web Animations); it fills the gaps between "a scene that plays itself" and a motion tool people and agents reach for first.

## 1. Where we stand

Already implemented and not redone here: the sixth kind, `data-in` / `data-out` presets with duration, start and easing, `data-keys` tracks on five properties, per-format overrides, the cover, speed, `sceneAnim.ts` shared by the stage and the player, the timeline with element bars and keyframe diamonds, MP4 / GIF / PNG / HTML export on two routes, seekable embeds and sixteen WebGL effects, deck-to-motion, `timing.json` and post-production.

What is missing, measured against the tools in §2:

| Gap | Today | Felt as |
|---|---|---|
| Physical motion | `spring` is one overshooting `cubic-bezier`; no bounce or stiffness to say | Everything moves on the same three curves; "make it bouncier" has no knob |
| Choreography | Automatic stagger in source order only; a group cannot say "children 80 ms apart" | Agents write ten `@start`s by hand and they drift when one moves |
| Change of state | A new state is a copy of the element fading in over the old (motion.md §11) | The commonest demo beat costs two elements and an exact overlay |
| Smart Animate / Magic Move | `data-transition="magic"` falls back to a fade | The single most "designed" transition is missing |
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

### 4.3 Vocabulary added in layer 02 (proposal)

| Attribute / token | Borrowed from | Meaning |
|---|---|---|
| `data-stagger="80ms [from-center\|from-end\|from-edges] [ease]"` on a parent | GSAP / Framer `staggerChildren` | Children with an automatic `data-in` start this far apart, in that order; the planner writes nothing into the children, so moving the parent's start moves them all |
| `data-in="type caret 1.2s"`, `erase`, `data-split="chars\|words\|lines"` | GSAP SplitText, kinetic type | Reveal by character / word / line in reading order, with a caret; the runtime splits at plan time, the source keeps the plain text |
| `data-to="@2s text:Done; background:#16a34a"` | Framer variants, AE hold keys | A change of state at a time: text and / or style applied from `t` (with an optional crossfade duration), one attribute instead of an overlay copy |
| `data-path="#btn @1.4s, #cta @2.6s smooth"` | AE motion paths, motion.md §11 finding | Move to other elements' anchors, resolved after layout in each format |
| `data-keys` properties `blur`, `color`, `background`, `radius`, `width`, `height` | AE / Smart Animate | More animatable properties, each with a sampler rule |
| `data-transition="magic 600ms snappy"` really interpolating | Keynote Magic Move, Figma Smart Animate | Same `id` (or `data-match`) in both scenes: position, size, rotation, opacity, colours and radius tweened across the overlap; others fade |

## 5. Runtime and playback

- **Browser runtime** (sandbox): unchanged contract. Springs need no runtime code (`linear()` goes straight into `el.animate`). Layer 02 adds plan kinds (`split`, `to`, `path`, `magic`) that `sceneAnim.ts` applies; each also gets a sampler rule.
- **Pure player** (core, layer 01): `sampleScene` emulates WAAPI's model for the plans: effects in creation order, fill modes (`both` / `forwards`), `replace` vs `add` composites per property (translate adds, scale multiplies, rotate adds, opacity / filter / clip replace), keyframe offsets with per-segment easing. `samplePiece` places scenes with `motionTimeline` and returns which scenes are on screen at `t` (two during a transition, with its progress).
- **Measured agreement** (layer 01): a `bouncy` `pop` entrance, `snappy` x/y keys, a `gentle` rotate track and an `ease-in` exit, sampled at 13 moments in headless Chromium 1243 against `sampleScene`, agree within 0.001 px / 0.0001 in opacity, once opacity is clamped to 0…1 as CSS clamps it (a spring overshoots the number, never the screen).
- **Determinism checks**: layer 02 adds a test that runs the same plans through Chrome (`check --snapshots`' seek check already exists) and compares `getComputedStyle` values to `sampleScene` at sampled times, so the two players are held together by a test, not by hope.

## 6. Editor (layer 04, proposal)

All in the existing timeline and Animation section (motion-editing.md), as concrete values:

- **Curve editor**: the easing of an entrance, exit or key segment drawn as a small graph; named presets (`smooth`, `snappy`, `bouncy`…) as chips; dragging the bounce handle writes `spring(0.27)`. The graph is drawn from `easeAt`, so it is exactly what plays.
- **Preset preview on hover** (motion-editing.md §7): the stage replays the element with the hovered preset; nothing is written until a click.
- **Stagger from multi-select**: three selected rows → "stagger 120 ms" writes `data-stagger` on their common parent when they share one, otherwise explicit `@start`s, one undo step.
- **Timeline zoom** to the current scene; **motion path** for `x`/`y` tracks and `data-path` drawn on the stage with draggable key dots.
- **Magic move pairs** drawn on the transition marker.

## 7. AI authoring surface (layer 03, implemented)

The agent already edits the files; what it lacked was a model to read and typed operations that cannot produce a bad attribute.

- **Read**: `outlineMotion(files, format?)` (core `motionModel.ts`) is the `MotionModel` without its compiled plans (a spring is 48 numbers): scenes with their windows and each element's index, tag, `id`, cut-short text, on-screen window, and its timing written back as the attribute would write it (`in: "rise 600ms @400ms snappy"`), so what an agent reads is what it passes back. Elements with nothing to say (no id, text or timing) are left out, the section always stays. `sampleMotion(files, times, {format, only})` plays `samplePiece` at each time and keeps only the values off rest plus a `visible` flag (inside its window, not transparent, not wholly clipped). Served as `tingly-design motion outline|sample <p>` and the MCP tools `motion_outline` / `motion_sample` (read-only hints); a delegated motion run may call the two through its launcher (`node tingly-design.mjs motion outline|sample`).
- **Write**: `editMotion(files, ops)` (core `motionEdit.ts`) applies `setEntrance`, `setExit`, `setKeys`, `retime`, `stagger`, `setEasing`, `setTransition`, `setSceneDuration` in order, each on what the last wrote, and returns the changed files, one change record per attribute (file, tid, element, before, after) and the planner's issues for each changed scene. It edits start tags only (`editTag`), so tids and everything else in the file stay put; a value that says the same as before in other units (`@0.4s` vs `@400ms`) is not rewritten. All or nothing: the first bad op returns `{op, code, params}` and no file. Decisions worth keeping:
  - An element is its `id` or its outline index (0 is the section, the camera); a duplicated id is an error, not a guess.
  - Numbers are milliseconds; strings take the attribute's units. New values are written in `formatTime`'s canonical units.
  - A new preset keeps the start, and the duration / easing only when they were not the old preset's defaults.
  - `retime` writes out an automatic entrance start (it depends on the elements before it); an exit with no start stays tied to the scene's end. Without targets it retimes the whole scene and, when scaling, its duration.
  - `stagger` writes explicit `@start`s (the `data-stagger` attribute is layer 02's); `from` takes start / end / center / edges.
  - `format` on an op writes that format's override (`data-in-<format>`) instead of the shared value.
  - Errors are codes; the server words them (`cli.motionEdit.<code>`, en and zh).
- **Where edits are written**: `POST /api/projects/:p/motion/edit` (`routes/motion.ts`, `applyMotionEdit`) reads the scene files, runs `editMotion` under the project lock, writes through `writeAtomic`, publishes the file events and records one change-log entry per file (actor `external`). It answers 409 while the editor's Claude Code works on the project (`activeDelegates`). `motion_edit` and `tingly-design motion edit --ops` go through that route when an editor runs on the projects folder, in process inside the server, and with no editor the command line writes the files itself. The editor's prompt bar does not get the tool: a delegated run edits the attributes directly and confirms with outline and sample (§11).
- **Taste**: `planScene` adds three warnings (core `TASTE`): an entrance under 100 ms or over 2 s (`slam`, `type`, `count` and an instant ≤ 40 ms cut excepted), more than four entrances *starting* within one 100 ms beat, and text on a spring whose bounce (`springBounceOf`: named value, `spring(b)`, or `1 − ζ` of the physical form) is over 0.5. Overlapping entrances are not counted: the automatic stagger overlaps them by design; calibrated to zero new warnings on the sample projects and the starter ([motion-taste.md](./motion-taste.md)).
- **Skill and system prompt**: the motion skill gains the rhythm table, the taste warnings and the three commands with every op's fields; `MOTION_SYSTEM` gets a taste line, and a delegated motion run is told how to call outline and sample.
- **Tests**: core `motionEdit.test.ts` (each op source in → source out, refusals, taste rules, outline and sample), server `motionTools.test.ts` (MCP tools, the route, the command line, en and zh errors, the refusal while a run works), the launcher in `agentWorkspace.test.ts`, and the `motion-bounce` eval ("make the title bounce in and stagger the cards"), scored through `motion outline`.

## 8. Export (layer 05, proposal)

| Output | From | Notes |
|---|---|---|
| **Lottie JSON / dotLottie** | `MotionModel` + `sampleScene` | Transform and opacity tracks become Lottie keyframes; springs and other non-bezier easings are baked to per-frame holds or fitted beziers; shapes / images / text-as-outlines as in motion.md §8; a "Lottie-safe" check lists what cannot go (embeds, video, filters, blend modes) |
| **Animated SVG** | Same mapping | CSS animations inside one SVG, `linear()` easings kept |
| **WebM with alpha / PNG sequence** | Existing frame pipeline with a transparent background | For overlays in an NLE |
| MP4 / GIF / HTML / PNG | Unchanged | Springs and new kinds come for free through the runtime |

## 9. Testing approach

- **Unit (core)**: easing evaluator against reference values; spring curves (start 0, end 1, overshoot ∝ bounce, monotone for bounce ≤ 0); token round trips through `formatAnim` / `formatKeys`; sampler against hand-computed frames for every preset, fills, composites, x/y folding, camera keys; piece sampling across transitions; every new vocabulary item gets a sampler test in the layer that adds it.
- **Agreement**: layer 02 adds a browser test that the sampler and Chrome's computed styles agree within 0.5 px / 0.005 opacity at sampled times for the sample projects.
- **Agent ops**: each `motion_edit` op is a pure function over source text, tested by source in / source out; an eval case in `evals/` ("make the title bounce in and stagger the cards") scores the tool route.
- **Editor / export e2e**: `pnpm e2e motion` extended per layer; vector exports checked by parsing the output (Lottie schema, frame count, a few sampled values) rather than by eye.
- Always: `pnpm test`, `pnpm typecheck`, `pnpm knip`, `pnpm depcheck` per layer; existing motion samples render the same frames (no new `check --snapshots` warnings).

## 10. The branch stack

All branches are local (no push, no PR, no merge into main until the owner says so). A layer is reviewable alone: its diff against its base is the change.

| # | Branch | Base | Scope | Acceptance | Parallel |
|---|---|---|---|---|---|
| 01 | `motion/01-foundation` | `main` (b1100f98) | `motionEase.ts` (springs → `linear()`, `easeAt`), `motionSample.ts` (pure WAAPI-semantics player), `motionModel.ts` (`MotionModel`, `samplePiece`), easing tokens wired into `easingOf` / `easingTokenOf` / `easeProgress`, skill lines for the new tokens | Unit tests for all of §9's first bullet; `pnpm test` and `pnpm typecheck` pass; old tokens unchanged | — |
| 02a | `motion/02a-vocabulary` | 01 | `data-stagger`, `type caret` / `erase` / `data-split`, `data-to`, `data-path`, more `data-keys` properties; planner + `sceneAnim.ts` + sampler rule + skill + checker for each | Each item: parser tests, sampler tests, a scene in a sample project using it, `check --snapshots` clean; Chrome-vs-sampler agreement test | with 02b, 03, 05 |
| 02b | `motion/02b-magic-move` | 01 | Real `magic` transition: identity matching (`id`, `data-match`), a `magic` plan kind over the transition overlap, sampler rule, editor marker shows pairs | Unit tests for matching and interpolation; sample scene pair; seek check clean; fade fallback for unmatched elements | with 02a, 03, 05 |
| 03 | `motion/03-ai-tools` | 01 | `motion outline` / `sample` / `edit` in `commands.ts` (CLI + MCP), pure edit ops in core, taste warnings, skill + `delegate.ts` prompt (implemented, §7) | Op tests source-in/source-out; CLI and MCP tool tests; an `evals/` case; ops reject bad input with i18n'd errors | with 02a, 02b, 05 |
| 04 | `motion/04-editor` | 02a | Curve / spring editor, preset hover preview, stagger from multi-select, timeline zoom, motion path overlay, magic-pair marker (needs 02b merged into the stack top) | e2e in `motion` suite; screenshots light, both languages; UI canvas board redrawn; i18n keys en + zh | after 02a (and 02b for the marker) |
| 05 | `motion/05-vector-export` | 01 | Lottie JSON / dotLottie and animated SVG from `MotionModel`, Lottie-safe check, FileMenu + `KIND_CLI` items, WebM alpha | Parsed-output tests (schema, frames, sampled values), CLI export test, matrix / coverage updated | with 02a, 02b, 03 |
| 06 | `motion/06-integration` | top of the stack after 02a, 02b, 03, 04, 05 | Rebase / merge the layers in order, fix conflicts, update `CLAUDE.md`, motion.md and docs (en + zh), full `pnpm e2e` motion suites | All checks green on the combined branch | last |

Later layers that add vocabulary rebase on 02a and add their Lottie / editor mapping then; 05 maps only what exists at its base and lists the rest as not Lottie-safe.

## 11. Open

- Whether the named springs should replace `spring`'s old curve in a future format version (kept for compatibility now).
- How `data-to` interacts with per-format overrides (a format-specific state change): probably `data-to-<format>` like the other timing overrides.
- Whether `motion_edit` should also be offered to the editor's prompt bar as structured actions, or the agent keeps writing attributes directly and the tool is for external agents only.
- Lottie text: glyph outlines (opentype.js, a new dependency) or Lottie's text layer with a font reference.

