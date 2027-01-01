# @dc/ui

Tingly Design's own extensions of Tingly Box's UI. Tingly Box's packages themselves are copied
unchanged, under their own names, into this workspace:

| Package | Folder | What it is |
| --- | --- | --- |
| `@tingly/ui` | `packages/tingly-ui` | the MUI theme (palettes, tokens, component overrides, fonts, radii), Tabler icons in MUI form, page primitives |
| `@tingly/composer` | `packages/tingly-composer` | the message box Projects writes in; the editor's request bar is a shell around it (`.design/composer.md`) |
| `@tingly/transcript` | `packages/tingly-transcript` | the session record Projects draws; the conversation column renders it (`.design/chat-transcript.md`) |

`node scripts/sync-tingly-box.mjs ../tingly-box [ref]` refreshes them (see `.design/design-ui.md`).
Every copied file starts with a header naming its Tingly Box path and commit; each package's
`SOURCE.json` records the commit and the file list. Edit them in Tingly Box, never here.

## What is here

What TD draws the Tingly Box way but Tingly Box does not export, built on `@tingly/ui`:

- `src/session/cssTokens.ts` (`@dc/ui/css-tokens`) — TB's size scales (text sizes and weights,
  radii, spacing aliases, motion, icon sizes, elevation) as CSS variable names and values,
  `--<group>-<key>` after TB's constants. `apps/editor/src/styles/base.css` declares them and a test
  keeps the two equal; the editor's plain CSS uses `var(--font-size-sm)`, `var(--radius-row)`, ….
- `src/session/PermissionModeSelect.tsx` (`@dc/ui/permission-mode`) — Tingly Box Projects'
  permission mode picker, ported by value.
- `src/session/primitives.tsx` (`@dc/ui`) — `RunFold`, `MessageCopy`: the TB primitives'
  signatures with the editor's named hosts.

## Rules

- No dependency on the editor, server or core packages; only `@tingly/ui`, MUI, emotion and React.
- Not published, and not an npm dependency of any outside package.
