# Button

An action, in four variants: primary (ink, one per view), brand (the one call to action on a marketing surface), secondary (hairline on surface) and danger (de…

`Tingly.Button` · Actions · Primary, brand, secondary, danger, disabled

## Use

In a page that loaded `components/bundle.js`:

```js
container.appendChild(Tingly.Button({ label: "…" }));
```

On a canvas artboard or a slide, which cannot run the bundle, draw it from its preview (`components/Button/preview.html`) with the token values of `api/tokens.md`.

## Notes

An action, in four variants: primary (ink, one per view), brand (the one call to action on a marketing surface), secondary (hairline on surface) and danger (destructive, negative text). Labels are verbs: "Connect provider", not "OK".

## Props (ButtonProps)

| prop | type | note |
| --- | --- | --- |
| `label` * | `string` |  |
| `variant` | `'primary' \| 'brand' \| 'secondary' \| 'danger'` |  |
| `disabled` | `boolean` |  |

`*` required.
