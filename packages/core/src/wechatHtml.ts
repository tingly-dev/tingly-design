import { marked, type Token, type Tokens } from 'marked';
import { parseDataFile } from './dash';
import { docOwnLook, type DocLook } from './docLook';
import type { DocElement } from './docDecor';

/**
 * A doc's Markdown as the HTML the WeChat Official Account editor keeps when it is pasted
 * (.design/wechat-export.md). The editor drops `<style>`, classes and `var()` and keeps what sits in a
 * tag's own `style` (the one class we write is the platform's own code-block structure), so every tag is written with its style attached from a table, not styled by
 * a sheet and inlined after. Pure: pictures and drawn blocks come in through the options, so the
 * editor, the server and the command line all make the same text.
 */
export interface WechatPicture {
  /** what goes in `src`: a `data:` address made by the caller */
  src: string;
  width?: number;
  height?: number;
}

export interface WechatOptions {
  /** what the article looks like: the doc's look (`docLookOf`), so the paste is what the editor shows; the doc's own look by default */
  look?: DocLook;
  colors?: Record<string, string>;
  /** the picture behind each local path the Markdown writes (as `docToMarkdown` lists them) */
  images?: Map<string, WechatPicture>;
  /** the picture of each drawn fence (`wechatFigures` lists them), by `figureKey` */
  figures?: Map<string, WechatPicture>;
  /** the label line of a container (`::: tip`), by id; core carries no wording, so without one the box has none */
  labels?: Partial<Record<WechatContainer, string>>;
}

/**
 * Block containers, the maintainer's vscode-wechat-md syntax (`::: tip` … `:::`): a closed catalogue, so every effect is known to
 * paste safely (inline styles only, no class). The inside is ordinary Markdown. Not nested. The WeChat export draws it with inline styles; the editor and
 * the HTML / PDF / PNG / Word exports draw it too, from the same table (`docContainers.ts`, `.design/platform-profile.md`).
 */
export const WECHAT_CONTAINERS = ['card', 'center', 'tip', 'info', 'warning'] as const;
export type WechatContainer = (typeof WECHAT_CONTAINERS)[number];
const OPEN = /^:::[ \t]*([a-z]+)[ \t]*$/;
const CLOSE = /^:::[ \t]*$/;

/** The Markdown cut at its containers: plain text between them, and each container's id with its inner Markdown. */
export function splitContainers(markdown: string): ({ box?: undefined; text: string } | { box: WechatContainer; text: string; raw: string })[] {
  const out: ({ box?: undefined; text: string } | { box: WechatContainer; text: string; raw: string })[] = [];
  const lines = markdown.split('\n');
  let plain: string[] = [];
  let fence = '';
  const flush = () => {
    if (plain.length) out.push({ text: plain.join('\n') });
    plain = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (f) fence = !fence ? f : f[0] === fence[0] && f.length >= fence.length ? '' : fence;
    const m = !fence && !f ? OPEN.exec(line) : null;
    if (m && (WECHAT_CONTAINERS as readonly string[]).includes(m[1])) {
      let end = -1;
      let inner = '';
      for (let j = i + 1; j < lines.length; j++) {
        const g = /^ {0,3}(`{3,}|~{3,})/.exec(lines[j])?.[1];
        if (g) inner = !inner ? g : g[0] === inner[0] && g.length >= inner.length ? '' : inner;
        if (!inner && !g && CLOSE.test(lines[j])) {
          end = j;
          break;
        }
      }
      if (end > 0) {
        flush();
        out.push({ box: m[1] as WechatContainer, text: lines.slice(i + 1, end).join('\n'), raw: lines.slice(i, end + 1).join('\n') });
        i = end;
        continue;
      }
    }
    plain.push(line);
  }
  flush();
  return out;
}

export type WechatIssue =
  | { kind: 'links'; count: number }
  | { kind: 'picture-missing'; path: string }
  | { kind: 'picture-remote'; url: string }
  | { kind: 'figure-missing'; lang: string }
  | { kind: 'html-dropped' };

export interface WechatLink {
  n: number;
  text: string;
  url: string;
}

export interface WechatResult {
  html: string;
  /** the plain-text twin for the clipboard's `text/plain` */
  text: string;
  links: WechatLink[];
  issues: WechatIssue[];
}

const DRAWN: Record<string, 'diagram' | 'math'> = { mermaid: 'diagram', latex: 'math', tex: 'math', math: 'math' };

export function figureKey(lang: string, source: string): string {
  return `${lang.toLowerCase()}\n${source}`;
}

/** The fences the editor has to draw into pictures before `markdownToWechat` can place them. */
export function wechatFigures(markdown: string): { key: string; lang: string; source: string; kind: 'diagram' | 'math' }[] {
  const out: { key: string; lang: string; source: string; kind: 'diagram' | 'math' }[] = [];
  const seen = new Set<string>();
  const walk = (tokens: Token[]) => {
    for (const t of tokens) {
      if (t.type === 'code') {
        const c = t as Tokens.Code;
        const lang = (c.lang ?? '').trim().split(/\s+/)[0].toLowerCase();
        const kind = DRAWN[lang];
        if (kind && c.text.trim()) {
          const key = figureKey(lang, c.text);
          if (!seen.has(key)) (seen.add(key), out.push({ key, lang, source: c.text, kind }));
        }
      } else if ('tokens' in t && Array.isArray((t as { tokens?: Token[] }).tokens)) walk((t as { tokens: Token[] }).tokens);
      else if (t.type === 'list') for (const item of (t as Tokens.List).items) walk(item.tokens);
    }
  };
  walk(marked.lexer(markdown, { gfm: true }));
  return out;
}

/**
 * The style of each tag, from the doc's look. What the article looks like is the doc's look and nothing else:
 * what you see in the editor is what is pasted (`.design/wechat-export.md`). A look with its own design
 * language is a design system the doc wears, never a decoration this table adds. A declaration list, no `var()`,
 * nothing the editor is known to drop (position, float, flex, grid, transform, shadow).
 *
 * No style names a font: the platform's own specification (developers.weixin.qq.com, plugin_spec) asks exporters
 * not to set any `font-family` — the platform draws its own tuned stack, and a written one draws differently on
 * iOS 17+. The preview page puts the platform's stack on its body to show what the paste becomes.
 */
export function wechatStyles(l: DocLook = docOwnLook()): Record<string, string> {
  const [h1, h2, h3] = l.sizes;
  const line = l.line;
  const size = l.body;
  const p = l.gap ?? 10;
  const codeSize = l.codeSize ?? 13;
  const indent = l.indent ?? 24;
  const heading = (size: number, top: number, bottom: number, extra = '') =>
    `font-size:${size}px;font-weight:${l.headingWeight};color:${l.heading};line-height:${l.headingLine};margin:${top}px 0 ${bottom}px;padding:0;${extra}`;
  const st: Record<string, string> = {
    root: `font-size:${size}px;line-height:${line};color:${l.ink};word-break:break-word;padding:${l.page ? '16px' : '0 8px'};margin:0;${l.page ? `background-color:${l.page};` : ''}`,
    h1: heading(h1, Math.round(h1 * 1.4), Math.round(h1 * 0.5)),
    h2: heading(h2, Math.round(h2 * 1.4), Math.round(h2 * 0.5)),
    h3: heading(h3, Math.round(h3 * 1.4), Math.round(h3 * 0.5)),
    h4: heading(l.h4 ?? size, 22, 8),
    h5: heading(15, 20, 8, `color:${l.muted};`),
    h6: heading(14, 20, 8, `color:${l.muted};`),
    p: `font-size:${size}px;line-height:${line};color:${l.ink};margin:${p}px 0;padding:0;`,
    strong: `font-weight:bold;color:${l.strong};`,
    em: 'font-style:italic;',
    del: 'text-decoration:line-through;',
    mark: `background-color:${l.mark};color:inherit;padding:0 1px;`,
    // the editor puts its own grey ground behind a bare <code>: say what the doc draws out loud
    code: `font-size:${codeSize + 1}px;color:${l.inlineCode};background-color:${l.ground};padding:1px 4px;border-radius:4px;`,
    pre: `background-color:${l.ground};border-radius:${l.radius}px;padding:12px 14px;margin:${p}px 0;overflow-x:auto;`,
    preCode: `font-size:${codeSize}px;line-height:${l.codeLine ?? 1.6};color:${l.ink};background:none;padding:0;display:block;white-space:pre-wrap;`,
    blockquote: `border-left:3px solid ${l.quote.bar};background-color:${l.quote.bg};color:${l.muted};padding:0 0 0 16px;margin:${p + 2}px 0;`,
    ul: `padding-left:${indent}px;margin:${p}px 0;list-style-type:disc;`,
    ol: `padding-left:${indent}px;margin:${p}px 0;list-style-type:decimal;`,
    li: `font-size:${size}px;line-height:${line};color:${l.ink};margin:4px 0;`,
    hr: `border:none;border-top:1px solid ${l.rule};margin:26px 0;height:1px;`,
    a: `color:${l.link};text-decoration:underline;`,
    sup: `color:${l.link};font-size:12px;vertical-align:super;line-height:1;`,
    img: `max-width:100%;border-radius:${Math.min(l.radius, 6)}px;display:block;margin:${p}px auto;`,
    figure: `margin:${p}px 0;text-align:center;`,
    figcaption: `font-size:${Math.max(12, size - 2)}px;line-height:1.5;color:${l.muted};margin:6px 0 0;text-align:center;`,
    table: `width:100%;border-collapse:collapse;margin:${p + 6}px 0;font-size:15px;display:table;`,
    th: `background-color:${l.tableHead};border:1px solid ${l.rule};padding:6px 10px;font-weight:600;text-align:left;color:${l.ink};`,
    td: `border:1px solid ${l.rule};padding:6px 10px;color:${l.ink};`,
    box: `margin:${p + 6}px 0;padding:12px 16px;border-radius:${Math.min(l.radius, 8)}px;`,
    boxCard: `background-color:${l.page || '#ffffff'};border:1px solid ${l.rule};`,
    boxCenter: 'text-align:center;',
    boxTip: `background-color:${l.quote.bg};border-left:4px solid ${l.quote.bar};`,
    boxInfo: `background-color:${l.ground};border-left:4px solid ${l.link};`,
    boxWarning: l.dark ? 'background-color:#3a2a0a;border-left:4px solid #f59e0b;' : 'background-color:#fff8ec;border-left:4px solid #f59e0b;',
    boxLabel: 'font-weight:bold;margin:0 0 6px;padding:0;',
    refs: `margin:32px 0 0;padding-top:12px;border-top:1px solid ${l.rule};`,
    refsTitle: `font-size:14px;font-weight:bold;color:${l.muted};margin:0 0 6px;`,
    ref: `font-size:12px;line-height:1.7;color:${l.faint};margin:0 0 2px;word-break:break-all;`,
  };
  // what the system adds to an element goes after the values above, so it wins; the platform keeps it because it is all inline
  for (const e of Object.keys(l.decor) as DocElement[]) {
    const key = e === 'quote' ? 'blockquote' : e;
    if (st[key] !== undefined) st[key] += `${l.decor[e]};`;
  }
  return st;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unesc = (s: string): string =>
  s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, d?: string, h?: string, n?: string) => (n ? (NAMED[n.toLowerCase()] ?? m) : String.fromCodePoint(d ? Number(d) : parseInt(h!, 16))));

const ALIGN: Record<string, string> = { left: 'left', center: 'center', right: 'right' };

class Writer {
  readonly st: Record<string, string>;
  readonly links: WechatLink[] = [];
  readonly issues: WechatIssue[] = [];
  private readonly urls = new Map<string, number>();
  private readonly noted = new Set<string>();
  private depth = 0;

  constructor(private readonly o: WechatOptions) {
    this.st = wechatStyles(o.look);
  }

  note(i: WechatIssue, key: string): void {
    if (this.noted.has(key)) return;
    this.noted.add(key);
    this.issues.push(i);
  }

  // ---------------------------------------------------------------- inline

  inline(tokens: Token[], pre?: { color: string | null; mark: boolean }): string {
    const state = pre ?? { color: null, mark: false };
    let x = '';
    const wrap = (inner: string): string => {
      let r = inner;
      if (state.color) r = `<span style="color:${state.color};">${r}</span>`;
      if (state.mark) r = `<span style="${this.st.mark}">${r}</span>`;
      return r;
    };
    for (const t of tokens) {
      switch (t.type) {
        case 'text':
        case 'escape': {
          const tt = t as Tokens.Text;
          x += tt.tokens?.length ? this.inline(tt.tokens, state) : wrap(tt.text);
          break;
        }
        case 'strong':
          x += `<strong style="${this.st.strong}">${this.inline((t as Tokens.Strong).tokens, state)}</strong>`;
          break;
        case 'em':
          x += `<em style="${this.st.em}">${this.inline((t as Tokens.Em).tokens, state)}</em>`;
          break;
        case 'del':
          x += `<span style="${this.st.del}">${this.inline((t as Tokens.Del).tokens, state)}</span>`;
          break;
        case 'codespan':
          x += `<code style="${this.st.code}">${(t as Tokens.Codespan).text}</code>`;
          break;
        case 'br':
          x += '<br>';
          break;
        case 'link':
          x += this.link(t as Tokens.Link, state);
          break;
        case 'image':
          x += this.picture(t as Tokens.Image);
          break;
        case 'html': {
          const tag = (t as Tokens.HTML).text.trim();
          if (/^<mark\b/i.test(tag)) state.mark = true;
          else if (/^<\/mark>/i.test(tag)) state.mark = false;
          else if (/^<span\b/i.test(tag)) {
            const name = /data-color="([a-z]+)"/i.exec(tag)?.[1];
            state.color = (name && ((this.o.colors ?? this.o.look?.colors ?? docOwnLook().colors) as Record<string, string>)[name]) || null;
          } else if (/^<\/span>/i.test(tag)) state.color = null;
          else if (/^<br\s*\/?>/i.test(tag)) x += '<br>';
          else this.note({ kind: 'html-dropped' }, 'html');
          break;
        }
        default:
          if ('tokens' in t && Array.isArray((t as { tokens?: Token[] }).tokens)) x += this.inline((t as { tokens: Token[] }).tokens, state);
          else if ('text' in t) x += String((t as { text: string }).text);
      }
    }
    return x;
  }

  /** A link to another article of the platform stays a link; any other address cannot be followed from an article, so it is numbered and listed at the end. */
  private link(l: Tokens.Link, state: { color: string | null; mark: boolean }): string {
    const text = this.inline(l.tokens, state);
    if (/^https?:\/\/mp\.weixin\.qq\.com\//i.test(l.href)) return `<a href="${esc(l.href)}" style="${this.st.a}">${text}</a>`;
    if (!/^(https?:|mailto:)/i.test(l.href)) return text;
    const plain = unesc(l.tokens.map((t) => ('text' in t ? String((t as { text: string }).text) : t.raw)).join(''));
    // the address already shown as the words needs no second line
    if (plain.replace(/^https?:\/\//i, '') === l.href.replace(/^https?:\/\//i, '')) return `<span style="${this.st.a}">${text}</span>`;
    let n = this.urls.get(l.href);
    if (!n) {
      n = this.links.length + 1;
      this.urls.set(l.href, n);
      this.links.push({ n, text: plain, url: l.href });
    }
    return `<span style="${this.st.a}">${text}</span><sup style="${this.st.sup}">[${n}]</sup>`;
  }

  private picture(t: Tokens.Image): string {
    const alt = esc(unesc(t.text || ''));
    // a Markdown title is the picture's caption: it goes under it, visible to the reader
    const caption = t.title ? esc(unesc(t.title)) : '';
    let path = t.href;
    try {
      path = decodeURI(path);
    } catch {
      // keep as written
    }
    const given = this.o.images?.get(path) ?? this.o.images?.get(t.href);
    if (given) return this.figure(this.img(given, alt), caption);
    if (/^data:image\//i.test(t.href)) return this.figure(`<img src="${esc(t.href)}" alt="${alt}" style="${this.st.img}">`, caption);
    if (/^https?:\/\//i.test(t.href)) {
      this.note({ kind: 'picture-remote', url: t.href }, `remote:${t.href}`);
      return this.figure(`<img src="${esc(t.href)}" alt="${alt}" style="${this.st.img}">`, caption);
    }
    this.note({ kind: 'picture-missing', path }, `missing:${path}`);
    return this.figure(`<span style="color:#888888;font-style:italic;">[${alt || 'image'}]</span>`, caption);
  }

  /** A picture with a caption: one section holding both, so the caption stays with it wherever the platform draws it. */
  private figure(img: string, caption: string): string {
    if (!caption) return img;
    return `<section style="${this.st.figure}">${img}<p style="${this.st.figcaption}">${caption}</p></section>`;
  }

  private img(p: WechatPicture, alt: string): string {
    // the platform asks for no fixed width (it breaks on narrower screens) and suggests `data-w` = the picture's own width
    const w = p.width ? ` data-w="${p.width}"` : '';
    return `<img src="${esc(p.src)}" alt="${alt}"${w} style="${this.st.img}">`;
  }

  // ---------------------------------------------------------------- blocks

  /** a Markdown text as blocks, containers included */
  markdown(text: string): string {
    return splitContainers(text)
      .map((seg) => (seg.box ? this.container(seg.box, seg.text) : this.blocks(marked.lexer(seg.text, { gfm: true }))))
      .join('');
  }

  private container(id: WechatContainer, text: string): string {
    const label = this.o.labels?.[id];
    const tone = id === 'card' ? this.st.boxCard : id === 'center' ? this.st.boxCenter : id === 'tip' ? this.st.boxTip : id === 'info' ? this.st.boxInfo : this.st.boxWarning;
    const l = this.o.look ?? docOwnLook();
    const color = id === 'warning' ? (l.dark ? '#fbbf24' : '#b45309') : id === 'info' ? l.link : l.heading;
    const head = label ? `<p style="${this.st.boxLabel}color:${color};">${esc(label)}</p>` : '';
    return `<section style="${this.st.box}${tone}">${head}${this.blocks(marked.lexer(text, { gfm: true }))}</section>`;
  }

  blocks(tokens: Token[]): string {
    let x = '';
    for (const t of tokens) {
      switch (t.type) {
        case 'heading': {
          const h = t as Tokens.Heading;
          const tag = `h${Math.min(h.depth, 6)}`;
          x += `<${tag} style="${this.st[tag]}">${this.inline(h.tokens)}</${tag}>`;
          break;
        }
        case 'paragraph':
          x += `<p style="${this.st.p}">${this.inline((t as Tokens.Paragraph).tokens)}</p>`;
          break;
        case 'text':
          x += `<p style="${this.st.p}">${this.inline((t as Tokens.Text).tokens ?? [t])}</p>`;
          break;
        case 'blockquote':
          x += `<blockquote style="${this.st.blockquote}">${this.blocks((t as Tokens.Blockquote).tokens)}</blockquote>`;
          break;
        case 'list':
          x += this.list(t as Tokens.List);
          break;
        case 'code':
          x += this.code(t as Tokens.Code);
          break;
        case 'table':
          x += this.table(t as Tokens.Table);
          break;
        case 'hr':
          x += `<hr style="${this.st.hr}">`;
          break;
        case 'html':
          this.note({ kind: 'html-dropped' }, 'html');
          break;
        default:
          break; // space, definitions
      }
    }
    return x;
  }

  private list(l: Tokens.List): string {
    const tag = l.ordered ? 'ol' : 'ul';
    const start = l.ordered && typeof l.start === 'number' && l.start !== 1 ? ` start="${l.start}"` : '';
    // a list inside an item sits right under its text, without the gap a list of its own has
    let x = `<${tag}${start} style="${this.depth ? this.st[tag].replace(/margin:[^;]*;/, 'margin:0;') : this.st[tag]}">`;
    this.depth++;
    for (const item of l.items) {
      const box = item.task ? (item.checked ? '☑ ' : '☐ ') : '';
      let lead = true;
      let inner = '';
      for (const t of item.tokens) {
        if ((t.type === 'text' || t.type === 'paragraph') && lead) {
          inner += box + this.inline((t as Tokens.Text).tokens ?? [t]);
          lead = false;
        } else inner += this.blocks([t]);
      }
      x += `<li style="${this.st.li}">${inner}</li>`;
    }
    this.depth--;
    return `${x}</${tag}>`;
  }

  private code(c: Tokens.Code): string {
    const lang = (c.lang ?? '').trim().split(/\s+/)[0].toLowerCase();
    if (DRAWN[lang] && c.text.trim()) {
      const fig = this.o.figures?.get(figureKey(lang, c.text));
      if (fig) return `<section style="text-align:center;margin:0 0 16px;">${this.img(fig, esc(lang))}</section>`;
      this.note({ kind: 'figure-missing', lang }, `figure:${lang}`);
    } else if (lang === 'csv' || lang === 'tsv') {
      const { table } = parseDataFile(c.text, lang);
      if (table && table.columns.length) {
        const cell = (tag: 'th' | 'td', v: unknown) => `<${tag} style="${this.st[tag]}">${esc(v == null ? '' : String(v))}</${tag}>`;
        const head = `<tr>${table.columns.map((k) => cell('th', k)).join('')}</tr>`;
        const rows = table.rows.map((r) => `<tr>${table.columns.map((k) => cell('td', r[k])).join('')}</tr>`).join('');
        return `<table style="${this.st.table}"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
      }
    }
    // the structure the platform's own code block has (the maintainer's vscode-wechat-md copies it, and its
    // output pastes into the editor close to as it was made): a section holding a pre with one <code> a line.
    // Our inline styles stay on it for the editor that does not take it as its own.
    const lines = c.text.replace(/\n$/, '').split('\n');
    const row = (l: string) => `<code style="${this.st.preCode}"><span leaf="">${l === '' ? '<br class="ProseMirror-trailingBreak">' : esc(l).replace(/ {2,}/g, (m) => '&nbsp;'.repeat(m.length))}</span></code>`;
    return `<section class="code-snippet__js" style="margin:0 0 16px;"><pre class="code-snippet__js code-snippet code-snippet_nowrap" data-lang="${esc(lang)}" style="${this.st.pre}">${lines.map(row).join('')}</pre></section>`;
  }

  private table(t: Tokens.Table): string {
    const cell = (tag: 'th' | 'td', c: Tokens.TableCell, i: number) => {
      const a = t.align[i] && ALIGN[t.align[i] as string];
      return `<${tag} style="${this.st[tag]}${a ? `text-align:${a};` : ''}">${this.inline(c.tokens)}</${tag}>`;
    };
    const head = `<tr>${t.header.map((c, i) => cell('th', c, i)).join('')}</tr>`;
    const rows = t.rows.map((r) => `<tr>${r.map((c, i) => cell('td', c, i)).join('')}</tr>`).join('');
    return `<table style="${this.st.table}"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
  }

  references(title: string): string {
    if (!this.links.length) return '';
    const items = this.links.map((l) => `<p style="${this.st.ref}">[${l.n}] ${esc(l.text)}: ${esc(l.url)}</p>`).join('');
    return `<section style="${this.st.refs}"><p style="${this.st.refsTitle}">${esc(title)}</p>${items}</section>`;
  }
}

/** The text of a block as the clipboard's plain twin: the words, one block to a line. */
function plainOf(html: string): string {
  return unesc(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|h[1-6]|li|tr|blockquote|section|table)>/gi, '\n')
      .replace(/<\/t[hd]>/gi, '\t')
      .replace(/<[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n'),
  ).trim();
}

/**
 * The Markdown as WeChat-ready HTML. `referencesTitle` is the heading of the list of addresses at the
 * end (core carries no wording; the editor passes its own).
 */
export function markdownToWechat(markdown: string, o: WechatOptions = {}, referencesTitle = 'References'): WechatResult {
  const w = new Writer(o);
  const body = w.markdown(markdown);
  const refs = w.references(referencesTitle);
  const html = `<section style="${w.st.root}">${body}${refs}</section>`;
  const issues = [...w.issues];
  if (w.links.length) issues.unshift({ kind: 'links', count: w.links.length });
  return { html, text: plainOf(body + refs), links: w.links, issues };
}
