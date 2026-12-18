# Deck → motion: turn a finished deck into a new motion piece

Status: **implemented**. The entry is Slides' Import / Export menu ("Convert to Motion…"), the
conversion is a pure core function (`packages/core/src/deckToMotion.ts`), the server writes the
result into a new project (`apps/server/src/routes/deckMotion.ts`), and a conversion report is kept
in the new project as `CONVERSION.md`. Reverse conversion (motion → slides) is not part of this. The Go backend serves the same route under the `convertMotion` capability (core's `convertDeckToMotion` and the report run in Goja; the new project's files match Node's byte for byte).

## The problem

A deck and a motion piece already share almost everything: a fixed-size `<section>` on a canvas,
the same closed HTML/CSS subset, the same inline styles and typefaces, the same `<aside>` note. A
person who has finished a deck often wants the two-minute version to play on its own — the "we
already made the slides, can it just play" ask — instead of rebuilding every scene by hand.

The two kinds differ in exactly one axis: slides advance on a click, motion advances on time. So
the conversion is mostly a **timing translation** on top of a markup copy, not a redraw.

## Decisions

Taken by the owner before implementation; they are settled, not proposals.

| Question | Decision |
|---|---|
| New project or the same project? | A **new sibling project**, `<deck>-motion` (a suffix on a name already in use). The deck is only read. |
| Build steps (`data-build-in`) | Kept, as **timed `data-in` entrances** at a default 1 s step; the scene grows with the number of steps. Listed in the report. |
| Scene length | **3 s** with no builds, **plus 1 s per build step**. |
| Transition | Mapped by its word: `fade 500ms`, `push 500ms`, `magic 500ms` (motion carries elements with the same id across, `.design/motion-magic.md`); none = cut. |
| Hidden slides (`hidden` on the section) | **Skipped**, and named in the report. |
| Speaker notes (`<aside>`) | Carried over unchanged as the scene note. |
| Formats | **One primary format** at the deck's current size. |
| Entry | Slides' Import / Export menu, under Export, **"Convert to Motion…"**, behind a confirm dialog. It makes another project rather than a file, so it sits after the deck's export formats and before the project package; the top bar carries no separate convert icon. |
| Failure | The whole new folder is rolled back; nothing half-made stays. |
| Report | A toast summary and a Markdown report inside the new project. |
| Large decks | Must not hang; the measured cost is reported (see below). |

## The mapping

| Deck | Motion | Notes |
|---|---|---|
| `<section id="intro">` | `scenes/intro.html` | A slide id that is not motion-safe (`A_B`) becomes `a-b`; the report says so. |
| deck order | `motion.json` `order` | Same order, minus hidden and unreadable slides. |
| section `style` (background, colour, fonts, layout) | unchanged | Values are inline, so they survive verbatim. |
| `deck.json` `faces` | `motion.json` `faces` | A face that points at a local file is copied into the new project. |
| `<aside>` | `<aside>` | Same element, same 4 000-character limit. |
| `data-transition="fade|push|magic"` | `data-transition="fade 500ms"` etc. | The slide's word already means "how this page leaves"; motion's scene transition is the same. Magic carries same-id elements across and fades the rest. |
| `data-build-in="<preset> [order N] [auto]"` | `data-in="<preset> @<time>"` | Preset names are identical (`fade|rise|drop|left|right|scale|pop`). Builds are grouped the way the presenter groups them: explicit `order N` first, `auto` joins the step before. |
| `<x-embed>` | same tag **with `data-seek`** | The motion renderer seeks an embed frame by frame; a live artboard, a frozen dashboard and a built-in effect all become seekable. |
| linked pages / imported artboards | same representation + `imports` records | The copy under `uploads/` travels whole, so a frozen dashboard and an artboard's siblings come along; the records let the new project keep checking the originals. |
| deck size (e.g. 4:3) | the primary format (`formatNameOf(size)`) | One format, at the deck's size. |

Build timing: the first step enters at 1 s, the second at 2 s, and so on; builds in one `auto`
group are staggered by 150 ms. Scene length is `3 s + steps × 1 s`, so the final state always has
time to read. Every step is listed in the report with its time and preset.

## What is not carried

- **Sections** (`deck.json` sections) and **`pptxImport`** have no motion equivalent and are left behind.
- A deck **cover** (a slide id) is just a slide; the conversion makes it scene 1 rather than a motion cover
  scene. A person who wants a poster cover adds one in the motion editor.
- `designSystems` on the deck are not installed into the new project: the slides' styles are already
  inline values, so the scenes draw the same without the system.
- A picture referenced by an absolute URL (not a file of the deck) is left as the URL and named in the report.

Motion-only concepts — keyframes, `data-out`, speed, audio, loop, a designed cover, several formats —
are not invented by a conversion. The result is a plain motion project that can be edited and then
exported like any other.

## The report

The new project holds `CONVERSION.md`, written in the person's language, with:

- the source deck and size, the scene count and total length;
- a table of scenes: source slide, scene id, length, transition, and each build's time and preset;
- the skipped slides (hidden) and every downgrade (magic, an unknown transition, an external URL, a
  renamed id, an added `data-seek`, a file that could not be read).

The same summary is shown as a toast when the new project opens. It is kept in `sessionStorage`
across the page load the open performs, not written into the deck.

## Scale and failure

The conversion is string rewriting plus copying the files a deck references. Measured on this
machine through the HTTP endpoint: a generated **50-slide deck** (one build and one picture each)
converts in **≈0.14 s** cold and **≈0.07 s** warm end to end, so the request is synchronous and
the dialog shows an indeterminate progress state; no background job is needed. The work is bounded
by the deck's own size, not by anything the conversion itself grows.

All writes go into a freshly created folder. If any write fails, the handler removes the folder,
so a failed conversion leaves no half-made project; the editor stays on the deck and reports the
error. A conversion refused before any write (wrong kind, no slides, an invalid name) creates
nothing at all.

## Open

- Reverse conversion (motion → slides) is not in scope.
- Automatic linking / syncing afterwards is not in scope: the two projects are independent.
- A designed cover, a second aspect ratio, or keyframe motion from a deck's builds would be a
  follow-up; today builds become timed entrances only.
- The 1 s build step and 3 s base are defaults, not settings; a per-conversion control can come
  later if people ask.
