# Card

A metric card: a label, the number in the stat style and one caption that says what it is compared with.

`Tingly.Card` · Data · A metric with its comparison

## Use

In a page that loaded `components/bundle.js`:

```js
container.appendChild(Tingly.Card({ value: "…" }));
```

On a canvas artboard or a slide, which cannot run the bundle, draw it from its preview (`components/Card/preview.html`) with the token values of `api/tokens.md`.

## Notes

A metric card: a label, the number in the stat style and one caption that says what it is compared with. Flat on surface with a hairline; the caption turns positive or negative only when the comparison is good or bad.

## Props (CardProps)

| prop | type | note |
| --- | --- | --- |
| `label` | `string` |  |
| `value` * | `string` |  |
| `caption` | `string` |  |
| `trend` | `'up' \| 'down'` |  |

`*` required.
