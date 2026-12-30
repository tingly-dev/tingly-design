# @dc/ui

The UI layer Tingly Design shares with Tingly Box. It is not published; the editor consumes its
TypeScript source from this workspace package.

## What is here

- `src/theme/` — Tingly Box's `@tingly/ui` theme (palettes, tokens, component overrides, fonts,
  radii) and `createAppTheme(mode, language)`. The editor's CSS tokens are derived from the same
  palettes (`apps/editor/src/theme.ts`), so the MUI look and the editor chrome cannot drift.
- `src/icons/` — Tabler icons in MUI form (`tablerMui`).
- `src/components/` — ported primitives: `CopyIconButton`, and the Projects transcript's
  `DisclosureRow` / `DisclosureChevron`.
- `src/hooks/useCopyFeedback.ts`, `src/utils/clipboard.ts`.
- `src/session/primitives.tsx` — our extensions (`RunFold`, `MessageCopy`) that keep the TB
  primitives' signatures while giving the editor's named hosts.
- `src/session/cssTokens.ts` (`@dc/ui/css-tokens`) — TB's size scales (text sizes and weights,
  radii, spacing aliases, motion, icon sizes, elevation) as CSS variable names and values,
  `--<group>-<key>` after TB's constants. `apps/editor/src/styles/base.css` declares them and a test
  keeps the two equal; the editor's plain CSS uses `var(--font-size-sm)`, `var(--radius-row)`, ….

Every copied file starts with a header naming its Tingly Box path and commit; edit it in Tingly Box,
never here. `SOURCE.json` records the commit and the file list.

## Syncing from Tingly Box

```bash
node packages/ui/scripts/sync-tingly-box.mjs ../tingly-box
```

The script copies the theme and the listed primitives, keeps TB's directory layout, adds the
source header, and rewrites `SOURCE.json`. It never touches `src/session/` or `src/index.ts`.
Add a component by naming it in `PACKAGE_FILES` in the script, then run it.

## Using it

```tsx
import createAppTheme from '@dc/ui/theme';
import { CopyIconButton, DisclosureRow, MessageCopy, RunFold } from '@dc/ui';
```

MUI components need a theme: `apps/editor/src/components/UiTheme.tsx` wraps the editor in
`ThemeProvider` with `createAppTheme(current theme id, UI language)`.

## Rules

- No dependency on the editor, server or core packages; only MUI, emotion, Tabler and React.
- Copied files keep TB's exports. Our additions live in `src/session/` or new files.
- The package is not published and is not an npm dependency of any outside package.
