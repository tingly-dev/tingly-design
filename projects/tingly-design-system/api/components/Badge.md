# Badge

A short status label with a dot.

`Tingly.Badge` · Status · Tones follow meaning

## Use

In a page that loaded `components/bundle.js`:

```js
container.appendChild(Tingly.Badge({ label: "…" }));
```

On a canvas artboard or a slide, which cannot run the bundle, draw it from its preview (`components/Badge/preview.html`) with the token values of `api/tokens.md`.

## Notes

A short status label with a dot. Tone follows meaning: brand for the current selection or plan, positive for healthy or connected, warning for degraded, negative for errors.

## Props (BadgeProps)

| prop | type | note |
| --- | --- | --- |
| `label` * | `string` |  |
| `tone` | `'neutral' \| 'brand' \| 'positive' \| 'negative' \| 'warning'` |  |

`*` required.
