import { Marked, type Tokens } from 'marked';
import DOMPurify from 'dompurify';
import type { XMarkdownProps } from '@ant-design/x-markdown';
import { readPageHref } from '@dc/core';

/**
 * An answer from the AI, as HTML: GitHub-flavoured Markdown, then sanitized. A fenced block
 * becomes a frame with a language label and its own `<pre>` (the copy button is added by
 * `ChatMarkdown` after it is in the page, so no control comes from the answer's own HTML), and
 * a picture is never a picture: a remote image would be a request nobody asked for, so its alt
 * text (or the file's name) stands in. Raw HTML in the answer is escaped and shown as text: Claude Code
 * talks about HTML files, and a literal `<h1>` must not become a heading. Single newlines stay line breaks (`breaks`), because a
 * plain answer used to be shown with `white-space: pre-wrap` and must look unchanged.
 * See .design/conversation-markdown.md.
 */

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Raw HTML in an answer is something it talks about (a design file's `<h1>`), never markup of the page:
 * inline it is escaped where it stands, a block of it becomes a paragraph of its text with its lines kept.
 */
function rawHtmlAsText(token: Tokens.HTML | Tokens.Tag): string {
  const text = escapeHtml(token.raw || token.text);
  return 'block' in token && token.block ? `<p>${text.trim().replace(/\n/g, '<br>')}</p>\n` : text;
}

const md = new Marked({ gfm: true, breaks: true, async: false });
md.use({
  renderer: {
    code(token: Tokens.Code) {
      const lang = (token.lang ?? '').trim().split(/\s+/)[0].replace(/[^a-z0-9+#.-]/gi, '');
      const body = token.escaped ? token.text : escapeHtml(token.text);
      const name = lang ? `<span>${escapeHtml(lang)}</span>` : '<span></span>';
      return `<div class="md-code"><div class="md-code-head">${name}</div><pre><code${lang ? ` class="language-${lang}"` : ''}>${body}</code></pre></div>`;
    },
    html: rawHtmlAsText,
    image(token: Tokens.Image) {
      const name = token.text || token.href.split('/').filter(Boolean).pop() || token.href;
      return `<span class="md-image" title="${escapeHtml(token.href)}">${escapeHtml(name)}</span>`;
    },
  },
});

/** Which links an answer may follow: `external` (http, https, mailto) opens a new tab, `page` shows a page link in place, null stays text. */
export function chatLink(href: string): 'external' | 'page' | null {
  if (/^(https?:|mailto:)/i.test(href)) return 'external';
  if (readPageHref(href)) return 'page';
  return null;
}

/**
 * x-markdown's options for an answer (`ChatMarkdown` adds its components): GFM with line breaks, raw HTML
 * shown as the text it is (`escapeRawHtml`), and DOMPurify behind that in case anything still makes a tag.
 */
export const CHAT_MARKDOWN = {
  config: { gfm: true, breaks: true, renderer: { html: rawHtmlAsText } },
  escapeRawHtml: true,
  dompurifyConfig: {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'svg', 'math', 'iframe', 'object', 'embed', 'video', 'audio', 'track', 'link', 'meta', 'base', 'script'],
    FORBID_ATTR: ['style'],
    ADD_ATTR: ['target', 'rel', 'loading', 'referrerpolicy'],
  },
} satisfies Partial<XMarkdownProps>;

export function chatMarkdown(text: string): string {
  const html = md.parse(text) as string;
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'img', 'picture', 'source', 'svg', 'math', 'iframe', 'object', 'embed', 'video', 'audio', 'track', 'link', 'meta', 'base'],
    FORBID_ATTR: ['style'],
    ADD_ATTR: ['target', 'rel'],
  });
}