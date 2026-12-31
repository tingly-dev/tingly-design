/**
 * The UI layer shared with Tingly Box: its MUI theme and the primitives ported from
 * `@tingly/ui` (and the Projects transcript's fold row). Copied sources keep Tingly Box's
 * layout and carry a header naming the file they came from; `scripts/sync-tingly-box.mjs`
 * refreshes them. See README.md.
 */
export { CopyIconButton, type CopyIconButtonProps } from './components/inputs/CopyIconButton';
export { DisclosureRow, DisclosureChevron } from './components/navigation/Disclosure';
export { useCopyFeedback } from './hooks/useCopyFeedback';
export { writeToClipboard } from './utils/clipboard';
export { default as createAppTheme } from './theme';
export type { ResolvedThemeMode, ThemeMode, ThemePalette } from './theme/types';
export type { ThemeTokens } from './theme/tokens';
export { MessageCopy, RunFold } from './session/primitives';
