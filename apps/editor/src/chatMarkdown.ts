import { Marked, type Tokens } from 'marked';
import DOMPurify from 'dompurify';

/**
 * Markdown as sanitized HTML, for the launcher's doc template previews (`TemplatePicker`); the
 * conversation's replies are drawn by `@tingly/transcript`, not by this. GitHub-flavoured Markdown,
 * then DOMPurify. A fenced block becomes a frame with a language label and its own `<pre>`, and a
 * picture is never a picture: its alt text (or the file's name) stands in, so nothing is fetched.
 * Raw HTML is escaped and shown as text, so a literal `<h1>` never becomes a heading. Single
 * newlines stay line breaks (`breaks`).
 */

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Raw HTML in the text is something it talks about (a design file's `<h1>`), never markup of the page:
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

export function chatMarkdown(text: string): string {
  const html = md.parse(text) as string;
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'img', 'picture', 'source', 'svg', 'math', 'iframe', 'object', 'embed', 'video', 'audio', 'track', 'link', 'meta', 'base'],
    FORBID_ATTR: ['style'],
    ADD_ATTR: ['target', 'rel'],
  });
}