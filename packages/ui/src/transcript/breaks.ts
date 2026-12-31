// Ported from tingly-box frontend/packages/transcript/src/breaks.ts @ ccda4bc0b. Synced by packages/ui/scripts/sync-tingly-box.mjs; edit it in Tingly Box and run that again.
import type { XMarkdownProps } from '@ant-design/x-markdown';

// Line breaks are hard breaks: the people and agents writing here type one line
// per line (notes, reports, chat), so a single newline renders as <br>, where
// CommonMark would fold it into a space. Blank lines still split paragraphs,
// and code (fenced or inline) keeps its own newlines.

/** marked config (x-markdown): a newline in text becomes a hard break. */
export const breaksConfig: NonNullable<XMarkdownProps['config']> = { breaks: true };
