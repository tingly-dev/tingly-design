// Ported from tingly-box frontend/packages/composer/src/index.ts @ 73a3adc7e. Synced by packages/ui/scripts/sync-tingly-box.mjs; edit it in Tingly Box and run that again.
// @tingly/composer: the message box Projects and Tingly Design share. See README.md.
export { Composer, type BtwAnswer, type ComposerAttachment, type ComposerProps, type SendMode } from './Composer';
export { ComposerPlusButton, ComposerPlusMenu, KIND_COL, SOURCE_COL, commandTip, type SlashCommand } from './ComposerPlusMenu';
export { ControlTooltip } from './ControlTooltip';
export { composerTokens } from './tokens';
export { PASTE_AS_FILE_CHARS, PASTE_AS_FILE_LINES, formatBytes, isLongText, lineCount, pastedTextFile, splitBySize, type RejectedUpload } from './files';
export { COMPOSER_NS, composerLocales } from './i18n';
