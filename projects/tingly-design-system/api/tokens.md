# Tokens

Every token of `tokens.json` with its CSS variable and value. Written from `tokens.json` each time it changes: change a value there, never here or in `tokens.css`.

Themes: `light`, `dark`. `light` is the default (`:root`); for another put `data-theme="<id>"` on the element that wraps the page. The tables give each theme's value for the places a variable cannot go.

## Colours

Write a colour as `color: var(--paper, #f7f7f4)`: the variable first, the `light` value as the fallback, both from the same row.

| token | CSS | Light | Dark | use |
| --- | --- | --- | --- | --- |
| `paper` | `var(--paper, #f7f7f4)` | `#f7f7f4` | `#111317` | The page and slide background. |
| `surface` | `var(--surface, #ffffff)` | `#ffffff` | `#1a1d23` | Cards, tables, panels and code blocks. |
| `line` | `var(--line, #e5e5e0)` | `#e5e5e0` | `#2b2f37` | Hairlines: card borders, table rules, dividers. |
| `ink` | `var(--ink, #16181d)` | `#16181d` | `#eceef2` | Titles and body text, on paper and surface. |
| `ink-muted` | `var(--ink-muted, #4a4f5a)` | `#4a4f5a` | `#b3b8c3` | Secondary text and captions, on paper and surface. |
| `ink-faint` | `var(--ink-faint, #696e79)` | `#696e79` | `#8b919d` | Footers, axis labels and timestamps, on paper and surface. |
| `brand` | `var(--brand, #2563eb)` | `#2563eb` | `#6d9bff` | Primary actions, links and the one highlighted series, on paper and surface. |
| `brand-soft` | `var(--brand-soft, #e9effd)` | `#e9effd` | `#1b2540` | Selected rows, chips and the tint behind brand text. |
| `positive` | `var(--positive, #15803d)` | `#15803d` | `#4ade80` | Healthy, connected and on-target states, on paper and surface. |
| `negative` | `var(--negative, #b91c1c)` | `#b91c1c` | `#f87171` | Errors and destructive actions, on paper and surface. |
| `warning` | `var(--warning, #b45309)` | `#b45309` | `#f59e0b` | Degraded states and things to watch, on paper and surface. |
| `accent` | `var(--accent, #2563eb)` | `#2563eb` | `#6d9bff` | The accent other surfaces pick up; an alias of brand. |

## Type

Set text in one of the styles below: give the element the class (a style `body` is `class="body"`), or write the values from the Styles table. No literal sizes of your own.

Families:

| family | CSS variable | stack |
| --- | --- | --- |
| `display` | `var(--font-display)` | `'Instrument Serif', Georgia, serif` |
| `sans` | `var(--font-sans)` | `'Inter', Arial, sans-serif` |

Styles:

| style | CSS | family | size | line height | weight | italic | letter spacing | optical size | use |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `cover-title` | `.cover-title` | `display` | `136px` | 1 | 400 |  | -2px |  | A deck's cover title, once. |
| `slide-title` | `.slide-title` | `display` | `76px` | 1.05 | 400 |  | -1px |  | Every content slide's title, at the top margin; a full sentence that states the point. |
| `stat` | `.stat` | `display` | `72px` | 1.1 | 400 |  | -1px |  | The one number a slide or card is about. |
| `lead` | `.lead` | `sans` | `30px` | 1.55 | 400 |  |  |  | The paragraph under a slide title; ink-muted, at most three lines. |
| `eyebrow` | `.eyebrow` | `sans` | `22px` | 1.4 | 600 |  | 3px |  | Product and topic above a title, in capitals, in brand. |
| `body` | `.body` | `sans` | `24px` | 1.5 | 400 |  |  |  | Captions, table text and footers; the smallest size on a slide. |

## Spacing

| token | CSS | value | use |
| --- | --- | --- | --- |
| `space-card-gap` | `var(--space-card-gap)` | `10px` | Between a number and its caption inside a card. |
| `space-stack` | `var(--space-stack)` | `28px` | Between eyebrow, title and lead. |
| `space-card-x` | `var(--space-card-x)` | `32px` | A card's side padding (28px top and bottom). |
| `space-margin` | `var(--space-margin)` | `128px` | The slide margin; 160px at the bottom where a footer sits. |

## Radius

| token | CSS | value | use |
| --- | --- | --- | --- |
| `radius-card` | `var(--radius-card)` | `14px` | Cards, panels, code blocks and charts. |
| `radius-control` | `var(--radius-control)` | `10px` | Buttons, inputs and badges. |

## Shadow

| token | CSS | value (light) | use |
| --- | --- | --- | --- |
| `raised` | `var(--raised)` | `0 1px 2px rgba(16, 18, 24, 0.04), 0 12px 32px -12px rgba(16, 18, 24, 0.14)` | Menus, popovers and the one featured card on a page; other cards stay flat with a hairline. |
