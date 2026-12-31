# @dc/ui

The UI layer Tingly Design shares with Tingly Box. It is not published; the editor consumes its
TypeScript source from this workspace package.

## What is here

- `src/theme/` — Tingly Box's `@tingly/ui` theme (palettes, tokens, component overrides, fonts,
  radii) and `createAppTheme(mode, language)`. The editor's CSS tokens are derived from the same
  palettes (`apps/editor/src/theme.ts`), so the MUI look and the editor chrome cannot drift.
- `src/icons/` — Tabler icons in MUI form (`tablerMui`).
- `src/components/` — ported primitives: `CopyIconButton`, `ControlTooltip`, and
  `DisclosureRow` / `DisclosureChevron` (`navigation/Disclosure.tsx`).
- `src/hooks/useCopyFeedback.ts`, `src/hooks/useInputHistory.ts`, `src/utils/clipboard.ts`.
- `src/composer/` (`@dc/ui/composer`) — Tingly Box's whole composer core (`@tingly/composer`):
  the message box Projects writes in. The editor's request bar is a shell around it with Design's
  extensions (`.design/composer.md`). Its strings are the `composer` i18n namespace
  (`src/composer/locales/`), which the editor registers next to its own.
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

`PACKAGES` in the script lists the Tingly Box packages copied: where each one's `src/` is, where it
lands here (`@tingly/ui` at the root, `@tingly/composer` under `src/composer/`) and which files to
take (all but tests when no list is given). Every copy keeps TB's layout and gets the source
header. An import of another package (`@tingly/ui/components/ControlTooltip`) is resolved through
that package's own `exports` map into a relative path to our copy. `SOURCE.json` is rewritten, and a
file TB removed is removed here. To copy another package (the transcript), add one entry. It never touches `src/session/` or `src/index.ts`.
Add a `@tingly/ui` file by naming it in its `PACKAGES` entry, then run the script.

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
