/**
 * A doc as one page of HTML: every tab in order (or one tab), images from the project, and the look
 * the doc wears. The page and every picture of it read the same document, so what the editor draws
 * is what the export and the run's look at it draw. Split from DocsApp so the run watcher can draw
 * it without importing the editor component.
 */
import { marked, type Token } from 'marked';
import DOMPurify from 'dompurify';
import { containersToHtml, docContainerCss, captionsAsFigures, docAnchors, docColumnOf, DOC_INDEX, relinkDoc, docLookCss, lookFontCss, tabFile, tabOrder, type DocJson } from '@dc/core';
import { api } from '../../api';
import { display, useStore } from '../../store';
import { t } from '../../i18n';
import { currentDocLook, systemFontBase } from './docLookState';

/** The doc as one page of HTML: every tab in order, images from the project. */
export function docHtml(d: DocJson, only?: string): string {
  const s = useStore.getState();
  const project = s.project!;
  // every heading gets the anchor the Markdown export gives it, and links into the doc point there (.design/docs-comments.md §4)
  const anchors = docAnchors(display(s, DOC_INDEX), (id) => display(s, tabFile(id)), only);
  const parts = tabOrder(d)
    .filter((t) => !only || t.id === only)
    .map((t) => {
      const md = relinkDoc(display(s, tabFile(t.id)) ?? '', t.id, anchors).replace(/\]\((\.\.\/)?((?:assets|uploads)\/[^)\s]+)\)/g, (_m, _p, path) => `](${api.rawBase(project)}${path})`);
      // a tab with no `# Title` of its own has no heading to land on: its section takes the tab's anchor
      const ids = anchors.ids[t.id] ?? [];
      const own = anchors.tabs[t.id] && ids[0] !== anchors.tabs[t.id] ? ` id="${attr(anchors.tabs[t.id])}"` : '';
      return `<section class="tab"${own}>${captionsAsFigures(anchored(DOMPurify.sanitize(withAnchors(containersToHtml(md, boxLabels()), ids))))}</section>`;
    });
  // what the doc wears is what the page draws: the doc's own look, or the design system and theme it chose (.design/doc-design-system.md)
  const { look, worn, tokens } = currentDocLook();
  // the doc's width setting: a text column (a worn system's doc-column is what Standard means), or the whole page
  const column = docColumnOf(d.settings.width, look.column);
  const measure = column === null ? '' : `max-width:${column}px;`;
  // the serif look names a hosted face: without the link the page (and every picture of it) draws a stand-in
  const serif = !worn && (d.settings.headingFont === 'serif' || d.settings.bodyFont === 'serif');
  const fonts = serif ? '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Source+Serif+4:wght@400;600;700&display=swap">' : '';
  // a system's faces: its hosted ones by @import (first in the sheet) and its font files from the project
  const faces = worn && tokens ? lookFontCss(tokens, systemFontBase(worn.system)) : '';
  return `<!doctype html><html lang="${d.settings.lang}"><head><meta charset="utf-8"><title>${d.title.replace(/[<&]/g, '')}</title>${fonts}<style>
${faces}
body{${measure}margin:40px auto;padding:0 24px}
${docLookCss(look)}${docContainerCss(look)}
img{max-width:100%}.tab+.tab{border-top:1px solid ${look.rule};margin-top:48px;padding-top:24px}@media print{.tab+.tab{break-before:page;border:0}}
</style></head><body>${parts.join('\n')}</body></html>`;
}

/** the label line of each container, in the editor's language */
const boxLabels = () => ({ tip: t('docs.wechat.box.tip'), info: t('docs.wechat.box.info'), warning: t('docs.wechat.box.warning') });

const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * A tab's HTML with its headings marked by their anchors, in the order `outlineOf` reads them (the
 * top-level headings). The mark is a data attribute because the sanitizer drops an `id` that names a
 * property of the page (`title`, `images`), which a heading may well be called; `anchored` turns it
 * into the `id` once the HTML is clean.
 */
function withAnchors(md: string, ids: string[]): string {
  const tokens = marked.lexer(md, { gfm: true });
  let n = 0;
  const out = tokens.map((t): Token => {
    if (t.type !== 'heading') return t;
    const id = ids[n++];
    if (!id) return t;
    const html = (marked.parser([t]) as string).replace(/^<h([1-6])>/, `<h$1 data-anchor="${attr(id)}">`);
    return { type: 'html', raw: t.raw, text: html, block: true, pre: false };
  });
  return marked.parser(out) as string;
}

const anchored = (html: string) => html.replace(/<h([1-6]) data-anchor="([^"]*)">/g, '<h$1 id="$2">');
