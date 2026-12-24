---
name: design-system
description: Read before creating or editing a design system under projects/ (design-system.json, tokens.json, README.md, components/, assets/, fonts/) — the file layout, the tokens.json grammar the page reads, the preview contract, and how canvases and decks install a system.
---

# Design systems

> Before you edit, read the project's current settings (sizes, installed design systems, formats, look) from the MCP `open` result's `settings`, the command line's `list <project> --json`, or the "Project settings now" line in your request, instead of guessing them from the files. When a request follows a settings change, rework what that change affects.

A design system is a folder under `projects/<name>/`, laid out as the original Design System type lays out `project/`:

| path | what |
|---|---|
| `design-system.json` | the index: `{"v":3,"layout":"files","createdOnFiles":{…},"title","namespace","libraries":[],"sections":{},"groups":[…],"assetGroups":{…},"blobs":{},"docs":{"readme":"project/README.md","sections":[]},"lastChange":{…}}`. `title` is the system's name; `namespace` the global `components/bundle.js` assigns. Keep every key you are not changing. `"editing": "code"` or `"off"` means the system is not edited here (see "A system synced from code"). |
| `tokens.json` | the tokens (grammar below). JSON, two-space indentation. |
| `tokens.css` | **generated** from tokens.json by the editor whenever tokens.json changes — never write it. |
| `README.md`, other `*.md` | the brand book; other top-level `*.md` files are further sections, titled by their first `#` heading. The end of `README.md` is **generated**, between `<!-- consuming-this-system:begin -->` and `…:end`: a `---` rule, then "## Consuming this system" (the namespace, what to load per surface: a standalone page, a canvas, a deck, a doc; a row per font family with how to fetch it; two rules) and "## Index" (a line per card under `api/`: tokens, icons and assets, the further sections, the components by group). Never write inside the markers; write the brand book above them. To use a system, read README.md, then the card of each thing you use. |
| `manifest.json` | **generated**, the original type's v3 entry point: `{"manifestVersion":3,"name","namespace","libraries","components":[{"name","group"?,"summary"?,"page"?}],"lastChange"?,"assetGroups":[{"name","tile"?,"order"?}],"sections"?}`. Written from design-system.json and the files; never write it (change design-system.json instead). |
| `api/tokens.md`, `api/components/<Comp>.md`, `api/assets/<Group>.md`, `api/icons.md` | **generated** cards: every token per theme with its variable; a component's purpose, how to call it, its README notes and its props (read from `<Comp>Props` in `components/<Comp>/<Comp>.d.ts` or `components/index.d.ts`); an asset group's notes and files; the names of an `IconName` union. Rewritten whenever a source changes, removed when their thing goes; never write them. |
| `components/<Comp>/README.md` | guidelines; the first sentence is the summary. `<Comp>` is an ASCII identifier. |
| `components/<Comp>/preview.html` | a live preview (contract below). `components/Cover/preview.html` is the cover above the brand book. |
| `components/bundle.js` | ONE classic script assigning `window.<namespace>`; line 1 `/* @ds-bundle: {"format":4,"namespace":"…","components":[{"name":"…"}]} */` orders the components. No `import`, no network, no literal `</script`. |
| `components/bundle.css`, `components/index.d.ts`, `components/<Comp>/<Comp>.d.ts` | the stylesheet (loaded after tokens.css) and the props as types: `export interface ButtonProps { /** What it says. */ label: string; /** @default 'primary' */ variant?: 'primary' \| 'ghost' }`. Documentation, never type-checked; the props table and the card read them. |
| `assets/<Group>/<file>` | logos, icons, images; `assets/<Group>/README.md` says what each is (and names a single-ink mark's ink). A file directly under `assets/` is in the group "Other". Fonts are not assets. |
| `fonts/<file>` | font files (`woff2`, `woff`, `ttf`, `otf`, `ttc`), listed by `tokens.json` `type.fonts[].file`. A `.ttc` (a font collection) is kept as a file and listed like any other, but browsers do not load a collection through `@font-face`: say so, and prefer a woff2 of the face the page needs. |

Files people attached to a request are kept in `uploads/`; read them as material. Nothing in the system may point at `uploads/`: copy a logo or picture it uses into `assets/<Group>/` and a font into `fonts/` (listed in `tokens.json`), and reference that copy.

The editor (`pnpm dev`, http://localhost:5173/?p=<name>) shows the system in the original page's order — Overview (the last change, the cover and the brand book), Colors per theme with contrast, Typography, Spacing, Corner radius, Shadows, a page per further token family, our Doc page, Components (live previews, README and props), Assets, Files (the folder, generated files marked) — and edits tokens in place. `lastChange` in design-system.json (`{by, at, via?, note?}`) is the Overview's "Last change" line; a `via` starting "CI" is a pipeline's write, shown with a banner that its next run may overwrite changes. `projects/tingly-design-system` is a full example: two themes, Instrument Serif and Inter, four components; the deck in `projects/tingly-design-intro-slides` is built from it.

## Starting from a look

`tingly-design new design-system <name> --look <id>` (or the New dialog's "Start from a look") writes a system from one of 36 ready-made looks instead of the blank starter: its colours (one theme), font families, radii and shadows, plus the generic text styles and spacing, and a README that keeps the look's MIT credit. The ids: clean `minimal-white corporate-clean swiss-grid arctic-cool soft-pastel xiaohongshu-white pitch-deck-vc`; editorial `editorial-serif magazine-bold academic-paper news-broadcast japanese-minimal midcentury`; bold `bauhaus memphis-pop neo-brutalism rainbow-gradient sunset-warm y2k-chrome vaporwave`; tech `blueprint engineering-whiteprint cyberpunk-neon terminal-green retro-tv sharp-mono glassmorphism aurora`; palettes `catppuccin-latte catppuccin-mocha dracula gruvbox-dark nord rose-pine solarized-light tokyo-night`. It also writes `components/`: `bundle.css` (the look's own rules, classes `lk-h1` `lk-h2` `lk-kicker` `lk-eyebrow` `lk-lede` `lk-card` `lk-card-soft|outline|accent` `lk-pill` `lk-pill-accent` `lk-divider` `lk-divider-accent` `lk-gradient-text` `lk-dim`), `bundle.js` with Title, Kicker, Card, Pill and Divider, their READMEs and previews, and a Cover in the look. Build new components on those classes so they keep the look. A look is only a start: edit tokens.json and the components afterwards like any other system, and keep the README's credit line.

## tokens.json

```json
{
  "name": "Acme",
  "version": 1,
  "color": {
    "themes": [{ "id": "light", "name": "Light" }, { "id": "dark", "name": "Dark" }],
    "tokens": [
      { "name": "surface", "value": { "light": "#fbf7f1", "dark": "#1d1a17" }, "usage": "Page background." },
      { "name": "ink", "value": { "light": "#2b2118", "dark": "#f3ece3" }, "usage": "Text, on surface." },
      { "name": "link", "value": "{ember}", "usage": "An alias of ember." }
    ]
  },
  "type": {
    "fonts": [{ "family": "Acme Sans", "file": "fonts/AcmeSans-Regular.woff2", "weight": "400" }],
    "hosted": [{ "family": "Noto Sans SC", "href": "https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;700&display=swap" }],
    "families": { "sans": "\"Acme Sans\", system-ui, sans-serif" },
    "groups": [{ "name": "Text", "family": "sans", "styles": [{ "name": "body", "fontSize": "16px", "lineHeight": 1.5, "fontWeight": 400, "usage": "Running text." }] }]
  },
  "spacing": { "tokens": [{ "name": "space-4", "value": "16px", "usage": "Card padding." }] },
  "radius": { "tokens": [{ "name": "radius-m", "value": "8px", "usage": "Buttons, cards." }] },
  "shadow": { "tokens": [{ "name": "raised", "value": "0 2px 8px rgba(0,0,0,0.12)", "usage": "Menus." }] }
}
```

What the page reads (anything else drops, and the editor's 问题 view says why):

- Every family but `type` is a **list** of `{name, value, usage}`. A name-to-value map (DTCG / W3C tokens) is not read: turn it into lists.
- Names: `[A-Za-z0-9][A-Za-z0-9_.-]{0,63}`, each used once across every family but type.
- Colours: hex (`#rgb`, `#rrggbb`, with alpha too) or `rgb() rgba() hsl() oklch() oklab() lab() lch() color()` with plain numbers, or an alias `"{other-colour}"` of a colour that exists. No named colours, `var()`, `color-mix()`. A plain string is the first theme's value; a theme without a value inherits the first theme's — so put the primary theme first. At most 8 themes.
- Lengths (`fontSize`, `letterSpacing`, spacing, radius): `px`, `rem`, `em`, `%` or a number (px). `lineHeight`: a length or a unitless number under 10. `fontWeight`: 1–1000, `"300 800"`, `normal`, `bold`. `fontStyle`: `normal` or `italic`. `opticalSize`: a number, compiled to `font-variation-settings: 'opsz' N` (for a variable face with an optical-size axis).
- `type.families`: font stacks ≤ 200 characters, no `; { } < > \` or functions. `type.fonts[].file` is a path under `fonts/`; `weight` is `"400"`, `"300 800"`, `normal` or `bold`, `style` `normal`, `italic` or `oblique`, and a face may also carry its `@font-face` descriptors `features` (four-letter tags with numbers: `"\"dlig\" 0, \"pnum\" 1"`) and `unicodeRange` (`"U+0-A3, U+E140-10FFFF"`). A descriptor in another form is dropped (the face stays) and named on the Issues page.
- `type.hosted` (this repository's extension; the original page keeps but ignores it): faces loaded from a `https://fonts.googleapis.com/css2?…` link. Installing the system into a deck turns them into the deck's typefaces.
- `shadow`: a box-shadow per token (or per theme like colours). A colour of the system may appear as `var(--colour)` (only that exact form, only a colour token), so the shadow follows the theme: `0 0 24px var(--accent)`; any other `var()` or `url()` drops the token. Any other top-level `{tokens:[…]}` key (`opacity`, `zIndex`…) becomes its own section. There is no motion family.
- Every token gets a `usage` note. A text colour's note names the surfaces it is legible on — "on surface and surface-raised" — and the editor shows the contrast on each.

## Changing a system

People edit the system in the editor while you work. Start from the files as they are now, never from a copy you read earlier, and change only what was asked.

- Before you restyle or rewrite a whole file (the README, a component, tokens.json), compare it with what you wrote last: every difference (words, bold, a colour, a size, a deletion) is the person's own edit. Keep or adapt each one, overrule it only where the request calls for it, never put back your old words or what they deleted, and name each one you changed in your reply.
- When you change a token's value, read `README.md` and the other sections: where they give or describe the old value ("the accent is #e85d2a"), correct those words to the new one and leave the rest as it is. tokens.css, manifest.json, the `api/` cards and the README's generated sections follow the files by themselves.
- A re-sync from a codebase or a design tool updates what changed, adds what is new, keeps usage notes, README prose, fonts, assets and whatever was added in the editor, and lists the tokens the source no longer defines: ask before removing them.

## A system synced from code

`"editing": "code"` in design-system.json marks a system kept in step with a codebase by Claude Code's `/design-sync`, which writes every file, tokens.css included, each time it runs. The editor opens it read-only, with a line that says why. Read it, answer questions about it and design with it like any other system. Asked to change it (a token, a component, a guideline, a re-sync): say that it is changed in its code, and have the person edit the code and run `/design-sync` again; something that arrived wrong (a missing component, a broken preview) is for them to tell Claude Code at the next `/design-sync`. If they no longer sync it and want to edit it here, confirm that a later `/design-sync` would replace what they change, then remove `editing` from design-system.json, every other key kept (the editor's "Edit here anyway" does the same). When you are the one running `/design-sync`, follow its own steps and keep `"editing": "code"`. `"editing": "off"` is editing turned off by whoever made the system: ask before you change anything, and remove the key only when the person says so.

## preview.html

```html
<!-- @dsCard group="Actions" height=88 subtitle="Two states" -->
<!doctype html>
<html>
<head><meta charset="utf-8"></head>
<body>
<div id="root"></div>
<script>
  document.getElementById('root').appendChild(Acme.Button({ label: 'Save' }));
</script>
</body>
</html>
```

- Line 1 is the marker: `group` sections the list, `height` is the row height (40–4000), `subtitle` a short note.
- The frame has already loaded tokens.css, bundle.css, the `libraries` the index lists, and bundle.js, and set `<html data-theme="<first theme>">`. Render one component in a few states; use `var(--token)` for every colour and length.
- No `<iframe>`, `<object>`, `<embed>`. Images by relative path (`../../assets/Logos/mark.svg`) or `data:`. Nothing loads from the network but the pinned script CDNs (an exact version: `react@18.3.1`) and Google Fonts.

## Installing into a doc, and the doc's own text styles

A doc installs a system from its top bar's Theme, the same copy (`ds/<folder>/tokens.json`) and record in `doc.json`; the doc keeps no colours, it reads the system when it is drawn (the editor page, HTML / PDF / PNG and the WeChat article). It takes the colours, the two faces and the corner radius from the system's generic roles, and everything a document draws from tokens whose names start with `doc-`. Write them when the system should speak for documents; a role you leave out is worked out from the generic ones, so none is required:

- colours (per theme, like any colour): `doc-heading` `doc-link` `doc-quote-bar` `doc-quote-bg` `doc-code-bg` `doc-code-ink` `doc-table-head` `doc-mark` `doc-rule`;
- text styles (a group named for documents, e.g. `Doc`): `doc-h1`…`doc-h4` (size; `doc-h1`'s weight and line height set every heading, `doc-h4`'s size the smaller ones), `doc-body` (size and line height), `doc-code` (code blocks; inline code is 1px larger);
- spacing: `doc-column` (text column px), `doc-gap` (between paragraphs), `doc-indent` (lists).

To dress an element beyond values (a bar beside a heading, a frame round a picture, a dashed rule), write the `doc` family in `tokens.json`, one token per element, its value a list of CSS declarations: `"doc": { "tokens": [ { "name": "h1", "value": "border-left: 6px solid {accent}; padding-left: 12px" }, { "name": "img", "value": "background-color: #ffffff; padding: 10px 10px 36px; border: 1px solid {line}" } ] }`. `{name}` is a colour or a length token of the system, filled in for the theme the doc wears. Elements: `h1`…`h6`, `p`, `quote`, `code` (inline), `pre`, `img`, `hr`, `table`, `th`, `td`, `a`, `ul`, `ol`, `li`, `mark`, `strong`. Only properties every output keeps are read: colours and backgrounds, borders, border-radius, padding, margin, font size, weight and style, letter-spacing, line-height, text-align, text-indent, text-decoration, text-transform, width, max-width, display (block, inline, inline-block), list-style-type. Shadows, positions, floats, flex, grid, transforms, `url()`, `var()` and `!important` are refused (the platform drops them) and named on the Issues page. **A document reads `tokens.json` only: the CSS of `components/bundle.css` (classes such as `wx-h1`) is for components and slides and has no effect on a doc.** The editor's page, the HTML / PDF / PNG exports and the WeChat article all apply the same declarations.

Sizes sensible for reading (body 10–28px, headings up to 72px); the slide text styles (`title`, `heading`…) are never used for documents. The system's "Doc" page lists each role as given or derived next to a sample Markdown drawn in the system. The built-in WeChat look (look id `wechat`, group `platform`) is the example, with a README that describes the platform's rules.

## Installing into a canvas or deck

A canvas or deck installs a system from its panel (nothing selected → 设计系统). Installing copies `tokens.json` to `ds/<folder>/tokens.json` in that project (and the font files it names to `ds/<folder>/fonts/…`), and adds `{"title","namespace":"<folder>","artifact":"projects/<system>","version","copiedAt"}` to the index's `designSystems`. `<folder>` is the namespace lowercased, other characters as `-`. Then colour fields offer the system's colours and the text style menu its styles; a deck also gets the system's fonts as typefaces. Re-install to pick up later changes.

## Craft

- Build from real sources (the codebase's styles and components, the brand's files): enumerate the inventory first, copy exact values, copy logos and fonts as files — never approximate a mark or invent a brand.
- Nothing to build from? A small first system: 6–10 colours in one theme, 5–7 text styles, 4 spacing steps, 3 radii, a one-paragraph README; say so.
- README is a brand book: voice, visual foundations, iconography, with real examples; usage rules that name tokens.
- Text holds 4.5:1 on the surfaces its note names, in every theme (3:1 at 24px and up). Colours that must be told apart differ in lightness, not hue alone.
- No AI tropes: blue-purple gradients, emoji cards, left-border accent cards.

## Punctuation

Text people read (on the page, in notes, titles and descriptions) uses its language's own punctuation: in English the curly apostrophe (’) and quotation marks (“ ” and ‘ ’), in Chinese full-width punctuation and the quotation marks the text already uses (“ ” or 「 」). Straight quotes only as code, HTML, CSS or JSON syntax, and for feet and inches.

## Look at what you made

`tingly-design check <name> --name --snapshots` checks the files and draws each view (overview, colors, type, spacing, radius, shadow, components, assets, files) as the editor's Export menu does, into `projects/<name>/renders/check/`. Read the PNGs to see the result; anything listed as "could not be drawn" is broken, and so is a script that "threw while the editor showed it"; "lists …, which is missing" names a file you referenced that is not there, and "did not load" a picture, font, style or script that never arrived. Warnings about the layout (text "cut off by its box", text that "runs past the edge", text "hard to read on its background", "nothing is drawn") are worth fixing unless the design means it. `tingly-design export <name> --name --as png --view <view>` draws one view. Component previews are frames and come out empty in these pictures. Run `tingly-design` as the editor that started you ships it, so it sees the same projects folder and version: `node cli.mjs …` when `cli.mjs` is in the working directory (the shipped bundle), `pnpm tingly-design …` in this repository, otherwise the installed `tingly-design …`; not `npx`, which may fetch another version. With Tingly Design's MCP server connected (`tingly-design mcp`, or the editor's `/mcp`), its `check`, `look` and `export` tools do the same (`look` hands the pictures back, one thing at a time with `pick`).

## Reference folders

A request may list "Reference folders": other projects, or folders of projects, the person wants this work to consult (a design system to match, sibling decks). Read them, and take values from them (tokens, wording, structure) by copying the value into this project; never link to a file in them, and never edit, create or delete anything in them.


## Pointing at a page

When your reply names a page you made or changed, link it so one click in the editor shows it: `[words](?p=<project>&at=<file>)`, the file relative to the project folder. Here, a design system has no page per file: link the project (`?p=<project>`) or name the page in words. Write it starting with `?p=`, and only for pages that exist.

## New projects

A request can need a separate artifact (a figure, a doc, a motion piece) that is best drawn as a project of its own, with its own index file and its own skill. Make it with `node scripts/new-project.mjs <this project> <canvas|slides|design-system|dashboard|doc|motion> <folder-name> ["Title"]` (`--size WxH` for canvas, slides and motion, `--look <id>` for a design system), which makes the project in a folder inside this project's folder and prints it; read that kind's skill and write its files there. Never write another project's index file by hand, and never mix its files with this project's own: nothing in this project's index lists it. Bringing the finished artifact into this project's pages is a separate step the person asks for: say where the project is instead of linking to its files.

## Narrowed for a platform

A system can be made for one place its work is published: add `"platform": "wechat"` at the top level of `tokens.json` (the copy a doc wears carries it). It is still a design system; the platform's profile (core's `platformProfile.ts`) only narrows it, and the Doc page and the Issues page list what the platform changes or draws badly. For WeChat Official Accounts: the platform draws its own typeface, so the system's fonts are not carried (leave `doc-*` text styles to sizes and weights); the reading column is 677px (`doc-column`); body text 14–18px at line height ≥ 1.4; text, links and secondary text at ≥ 4.5:1 on the page; in the `doc` family use plain colours, borders, padding, never gradients or widths over 677px; keep surfaces plain colours so the platform's automatic dark mode inverts them well. The built-in "WeChat" look is the example. Prefer starting a WeChat system from it (`POST …/design-systems {look: "wechat"}`) and changing colours and `doc` decorations rather than writing one from nothing.
