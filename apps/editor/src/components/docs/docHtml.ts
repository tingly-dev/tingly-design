/**
 * A doc as one page of HTML: every tab in order (or one tab), images from the project, and the look
 * the doc wears. The page and every picture of it read the same document, so what the editor draws
 * is what the export and the run's look at it draw. Split from DocsApp so the run watcher can draw
 * it without importing the editor component.
 */
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { captionsAsFigures, docColumnOf, docLookCss, lookFontCss, tabFile, tabOrder, type DocJson } from '@dc/core';
import { api } from '../../api';
import { display, useStore } from '../../store';
import { currentDocLook, systemFontBase } from './docLookState';

/** The doc as one page of HTML: every tab in order, images from the project. */
export function docHtml(d: DocJson, only?: string): string {
  const s = useStore.getState();
  const project = s.project!;
  const parts = tabOrder(d)
    .filter((t) => !only || t.id === only)
    .map((t) => {
      const md = (display(s, tabFile(t.id)) ?? '').replace(/\]\((\.\.\/)?((?:assets|uploads)\/[^)\s]+)\)/g, (_m, _p, path) => `](${api.rawBase(project)}${path})`);
      return `<section class="tab">${captionsAsFigures(DOMPurify.sanitize(marked.parse(md, { gfm: true, async: false }) as string))}</section>`;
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
${docLookCss(look)}
img{max-width:100%}.tab+.tab{border-top:1px solid ${look.rule};margin-top:48px;padding-top:24px}@media print{.tab+.tab{break-before:page;border:0}}
</style></head><body>${parts.join('\n')}</body></html>`;
}
