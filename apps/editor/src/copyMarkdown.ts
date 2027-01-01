import { writeToClipboard } from '@tingly/ui/utils/clipboard';
import { fillContent } from '@dc/core';
import { contentValuesOf } from './contentValues';
import { download } from './local';
import { t } from './i18n';
import { toast, useStore } from './store';

/**
 * "Copy as Markdown" for every kind that reads as text (.design/copy-markdown.md): one way onto the
 * clipboard and one set of toasts. The async Clipboard API in a secure context, otherwise the
 * hidden-textarea copy Tingly Box uses (`writeToClipboard`, a plain-HTTP address or a host frame
 * without `clipboard-write`); a browser that refuses both gets the text as a `.md` file, said in a
 * toast. Nothing is written to the project, so a read-only preview copies the same way.
 */
export async function copyMarkdown(markdown: string, name: string): Promise<boolean> {
  if (!markdown.trim()) {
    toast(t('common.transfer.mdEmpty'), 'error');
    return false;
  }
  try {
    await writeToClipboard(markdown);
    toast(t('common.transfer.mdCopied'));
    return true;
  } catch {
    download(`${name}.md`, markdown, 'text/markdown');
    toast(t('common.transfer.mdCopyFallback'));
    return false;
  }
}

/**
 * A page with an adopted work's words written in (`content.json`, `.design/content-i18n.md` §13), so the
 * Markdown carries the text a person sees rather than the bare keys; a single-language work is read as written.
 */
export function withContentWords(): (source: string) => string {
  const values = contentValuesOf(useStore.getState());
  return values ? (source) => fillContent(source, values) : (source) => source;
}
