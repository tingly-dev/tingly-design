# Tingly Design System

The shared look of the Tingly projects: [Tingly Box](https://github.com/tingly-dev/tingly-box), the open-source AI gateway that connects any agent to any model, and Tingly Design, the local design workspace this system lives in. The values come from the Tingly Box homepage and web UI; the sample deck (`projects/tingly-design-intro-slides`), the console mockups (`projects/tingly-box-console-canvas`) and the usage dashboard (`projects/tingly-box-usage-dashboard`) are built with it.

## Voice

- Say what it does, then how: "Any agent, any model, one endpoint", not "Next-generation AI orchestration".
- Name real things: agents, providers, protocols, ports, commands. `npx tingly-box@latest` beats "easy to install".
- Plain words, short sentences, no exclamation marks and no superlatives we cannot measure.

## Visual foundations

- **Paper, not white**: pages and slides sit on `paper`; cards, tables and code on `surface` with a 1px `line` border. Cards stay flat; `raised` is for menus, popovers and at most one featured card.
- **One accent**: `brand` blue marks the primary action, links and the one series a chart is about. Everything else stays in ink and gray.
- **Status colours mean status**: `positive` for healthy or connected, `negative` for errors, `warning` for degraded. Never decoration.
- **Two typefaces**: Instrument Serif (`display`) for titles and headline numbers, Inter (`sans`) for everything else. Titles are sentences in sentence case.
- **Type scale**: 136 / 76 / 30 / 24 px on slides; nothing smaller than 22px on a slide.
- **Radius**: `radius-card` (14px) for cards and panels, `radius-control` (10px) for buttons, inputs and badges.
- **Dark sections**: a cover or hero may run on the dark theme (`#111317`) with a faint dot grid, as on the Tingly Box homepage.

## Usage

| Need | Use |
|---|---|
| Slide title | `slide-title` in `ink` |
| Product and topic above the title | `eyebrow` in `brand`, capitals |
| Paragraph under the title | `lead` in `ink-muted`, at most three lines |
| The number a slide is about | `stat` inside a `Card` |
| Footer and page number | `body` in `ink-faint`, pinned 64px from the bottom |
| Primary action | `Button` with `variant: "primary"`; one per view |

Text contrast: `ink`, `ink-muted`, `ink-faint`, `brand`, `positive`, `negative` and `warning` all hold 4.5:1 on `paper` and `surface` in both themes.

<!-- consuming-this-system:begin -->
---

## Consuming this system (generated — do not edit)

`components/bundle.js` defines `window.Tingly` (4 components); `components/bundle.css` is its stylesheet; `tokens.css` is every token as a CSS variable plus `@font-face` for the fonts. Build any UI from these components; never hand-build a control the system provides.

- **Standalone page:** link `tokens.css` then `components/bundle.css`, then load `components/bundle.js` as a classic script (paths from the page to this system's folder). `light` is the default theme; `data-theme="<id>"` on the wrapping element picks another (`light`, `dark`).
- **Design canvas:** install this system from the canvas's Theme panel (it is copied to `ds/<folder>/`). An artboard loads only inline styles and Google Fonts and cannot run the bundle: write each value from `api/tokens.md`, or copy the `:root { … }` blocks of `tokens.css` into the artboard's `<helmet><style>` to keep the variables; draw a component from its preview's markup.
- **Slides deck:** install it the same way; a slide takes the token values (not `var()`) and the fonts below.
- **Document:** a doc wears this system from its Theme menu and reads `tokens.json` only (colours, type and the `doc` family); nothing to copy.

**Fonts.**

| family | how to fetch it |
| --- | --- |
| `Instrument Serif` | Google Fonts (https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&display=swap), loaded by `tokens.css` |
| `Inter` | Google Fonts (https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap), loaded by `tokens.css` |

**Read, per thing:** `api/tokens.md`; `api/components/<Comp>.md` for a component; `api/assets/<Group>.md` for an asset group. After this README, read the cards you need together; none depends on another.

**Two rules.** Before you use a thing (a component, a token, an icon, an asset) read its card from the index below; a value you did not read from a card is a guess. `tokens.json`, `manifest.json`, `components/index.d.ts`, `design-system.json` are sources for tools: hand them over by path, never copy their text.

## Index (generated — do not edit)

**Tokens**

- `api/tokens.md`: every token per theme with its variable (25 tokens, 2 themes).

**Icons and assets**

- `api/assets/Marks.md`: 2 files.

**Components** (`api/components/<Comp>.md`, 4)

- **Actions**: `Button`: An action, in four variants: primary (ink, one per view), brand (the one call to action on a marketing surface), secondary (hairline on surface) and danger (de…
- **Status**: `Badge`: A short status label with a dot
- **Data**: `Card`: A metric card: a label, the number in the stat style and one caption that says what it is compared with
- **Text**: `Eyebrow`: The product and topic above a title, in capitals and brand: "TINGLY BOX · GATEWAY"

<!-- consuming-this-system:end -->
