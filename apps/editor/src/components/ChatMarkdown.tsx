import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { ComponentProps as XProps, XMarkdownProps } from '@ant-design/x-markdown';
import { chatMarkdown } from '../chatMarkdown';
import { readPageHref } from '@dc/core';
import { followPageLink } from '../pageLink';

/**
 * What the AI answered, read as Markdown (.design/conversation-markdown.md): x-markdown
 * (GFM + breaks) renders paragraphs, lists, tables, quotes and headings in the editor's
 * look, a fenced block gets its language and a copy button, links open in a new tab and
 * only http, https and mailto are followed, and a picture is loaded lazily and never from
 * a protocol that is not http(s). It falls back to the old marked + DOMPurify renderer
 * when x-markdown is not there. Streaming passes the partial answer so chunks render in
 * place, without the same words appearing twice.
 */

type XModule = typeof import('@ant-design/x-markdown');

// started when the page loads, so an answer almost never waits for the chunk
const xmd: Promise<XModule | null> = import('@ant-design/x-markdown').catch(() => null);

/** Sanitizing: same policy as the fallback renderer, except images may load (http/https only, handled below). */
const SANITIZE: NonNullable<XMarkdownProps['dompurifyConfig']> = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ['style', 'form', 'input', 'svg', 'math', 'iframe', 'object', 'embed', 'video', 'audio', 'track', 'link', 'meta', 'base', 'script'],
  FORBID_ATTR: ['style'],
  ADD_ATTR: ['target', 'rel', 'loading', 'referrerpolicy'],
};

const MD_CONFIG: NonNullable<XMarkdownProps['config']> = { gfm: true, breaks: true };

type Dom = { attribs?: Record<string, string>; children?: Dom[]; type?: string; name?: string };

function attribs(domNode: unknown): Record<string, string> {
  return ((domNode as Dom | undefined)?.attribs ?? {}) as Record<string, string>;
}

/** A fenced block: its language, its own `<pre>`, and the copy button added here rather than by the answer. */
function CodeBlock({ domNode, children }: XProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const code = ((domNode as Dom | undefined)?.children ?? []).find((c) => c.type === 'tag' && c.name === 'code');
  const lang = /language-([a-z0-9+#.-]+)/i.exec(code?.attribs?.class ?? '')?.[1] ?? '';
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = () => {
    const text = ref.current?.textContent ?? '';
    clearTimeout(timer.current);
    const done = () => {
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), 1400);
    };
    const fallback = () => {
      // no clipboard (or the page is not focused): leave the code selected so ⌘C still works
      const el = ref.current;
      if (!el) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  };

  return (
    <div className="md-code">
      <div className="md-code-head">
        <span>{lang}</span>
        <button type="button" className={`md-copy${copied ? ' copied' : ''}`} aria-label={copied ? t('common.copied') : t('common.copy')} onClick={copy}>
          {copied ? t('common.copied') : t('common.copy')}
        </button>
      </div>
      <pre ref={ref}>{children}</pre>
    </div>
  );
}

/**
 * Only http, https and mailto are followed, plus a page link (`?p=<project>&at=<file>`, which Claude Code
 * is told to write when it names a page): that one shows the page in place. Anything else stays plain
 * text (a relative link would navigate the editor away).
 */
function SafeLink({ domNode, children }: XProps) {
  const href = attribs(domNode).href ?? '';
  if (readPageHref(href)) return (
    <a href={href} className="md-page-link" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); followPageLink(href); }}>
      {children}
    </a>
  );
  if (!/^(https?:|mailto:)/i.test(href)) return <span>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** A remote picture loads lazily and without a referrer; a local or odd URL keeps the alt text, never a request nobody asked for. */
function SafeImage({ domNode }: XProps) {
  const a = attribs(domNode);
  const src = a.src ?? '';
  const alt = a.alt ?? '';
  if (!/^https?:/i.test(src)) return <span className="md-image" title={src}>{alt || src.split('/').filter(Boolean).pop() || src}</span>;
  return <img src={src} alt={alt} title={a.title} loading="lazy" referrerPolicy="no-referrer" />;
}

const COMPONENTS: NonNullable<XMarkdownProps['components']> = { pre: CodeBlock, a: SafeLink, img: SafeImage };

/** The previous renderer: used for the first frame before the chunk arrives, and when x-markdown cannot load. */
function Legacy({ text, bad, frame }: { text: string; bad?: boolean; frame: string }) {
  const { t } = useTranslation();
  const html = useMemo(() => chatMarkdown(text), [text]);
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const copy = t('common.copy');
    for (const block of el.querySelectorAll<HTMLElement>('.md-code')) {
      const head = block.querySelector('.md-code-head');
      if (!head || head.querySelector('.md-copy')) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'md-copy';
      button.textContent = copy;
      button.setAttribute('aria-label', copy);
      head.append(button);
    }
    for (const a of el.querySelectorAll<HTMLAnchorElement>('a')) {
      if (/^(https?|mailto):/i.test(a.getAttribute('href') ?? '')) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      } else if (readPageHref(a.getAttribute('href') ?? '')) a.classList.add('md-page-link');
      else a.removeAttribute('href');
    }
  }, [html, t]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const page = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.md-page-link');
    if (page && !(e.metaKey || e.ctrlKey || e.shiftKey)) {
      e.preventDefault();
      followPageLink(page.getAttribute('href') ?? '');
      return;
    }
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('.md-copy');
    if (!button || !box.current?.contains(button)) return;
    const code = button.closest('.md-code')?.querySelector('pre code');
    if (!code) return;
    clearTimeout(timer.current);
    const done = () => {
      button.textContent = t('common.copied');
      button.classList.add('copied');
      timer.current = setTimeout(() => {
        button.textContent = t('common.copy');
        button.classList.remove('copied');
      }, 1400);
    };
    const fallback = () => {
      const range = document.createRange();
      range.selectNodeContents(code);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(code.textContent ?? '').then(done, fallback);
    else fallback();
  };

  return <div ref={box} className={frame} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

/**
 * One answer. `streaming` says the text is still growing (the running turn's partial
 * answer): x-markdown keeps the parsed chunks in place and adds no fade animation, so
 * what is already on screen does not flicker or repeat. `className` replaces the frame
 * (`run-result md`) for a reply read as a conversation block (the ported transcript's
 * `conv-md`); the Markdown engine is the same either way.
 */
export const ChatMarkdown = memo(function ChatMarkdown({ text, bad, streaming, className }: { text: string; bad?: boolean; streaming?: boolean; className?: string }) {
  const [mod, setMod] = useState<XModule | null>(null);
  useEffect(() => {
    let live = true;
    void xmd.then((m) => {
      if (live && m) setMod(m);
    });
    return () => {
      live = false;
    };
  }, []);
  const frame = `${className ?? 'run-result md'}${bad ? ' bad' : ''}`;
  if (!mod) return <Legacy text={text} bad={bad} frame={frame} />;
  const X = mod.default;
  return (
    <div className={`${frame} xmd`}>
      <X
        content={text}
        config={MD_CONFIG}
        components={COMPONENTS}
        dompurifyConfig={SANITIZE}
        openLinksInNewTab
        streaming={streaming ? { hasNextChunk: true, enableAnimation: false } : undefined}
      />
    </div>
  );
});
