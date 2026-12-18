import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SIZE_RANGE, SLIDE_BASE_CSS, SLIDE_H, SLIDE_W, type ProjectPreview as Data } from '@dc/core';
import type { ApiClient } from '@dc/core/contract';
import { BoardMap, DatasetLine, Outline } from '../components/launcher/PreviewParts';

export type ProjectPreviewData = Data;
export interface ProjectPreviewProps {
  kind: Data['kind'];
  /** Also accepts partial list responses from older servers. */
  preview?: unknown;
  fallback?: ReactNode;
}

/** Only pay for the launcher's parsers when the host needs the files fallback. */
export async function projectPreviewFromFiles(kind: Data['kind'], files: Record<string, string | { content: string }>): Promise<Data | undefined> {
  try {
    const { projectPagePreview } = await import('./previewFiles');
    const text: Record<string, string> = Object.create(null);
    for (const [path, value] of Object.entries(files)) {
      const content = typeof value === 'string' ? value : value?.content;
      if (typeof content === 'string') text[path] = content;
    }
    const data = await projectPagePreview(kind, undefined, text);
    return draw(data) ? data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A card whose own preview is partial (`isPreviewComplete` says so) is drawn from the project's files:
 * one `files()` read, then the same parsers as `projectPreviewFromFiles`. Undefined when it cannot be drawn.
 */
export async function loadProjectPreview(client: Pick<ApiClient, 'files'>, card: { name: string; kind: Data['kind'] }): Promise<Data | undefined> {
  try {
    return await projectPreviewFromFiles(card.kind, (await client.files(card.name)).files);
  } catch {
    return undefined;
  }
}

const dimension = (n: number) => Number.isFinite(n) && n > 0 && n <= SIZE_RANGE.max;
const text = (s: unknown): s is string => typeof s === 'string' && !!s.trim();
const color = (s: unknown): s is string => text(s) && /^(?:#[\da-f]{3,4}|#[\da-f]{6}(?:[\da-f]{2})?|(?:rgb|hsl)a?\([\d.,% /+-]+\)|[a-z]+)$/i.test(s);

// Parse inertly, never attach any project nodes to the host. The sandbox and CSP
// remain mandatory even for filtered HTML (including parser recovery on reparse).
function documentFor(source: string, canvas: boolean) {
  if (typeof document === 'undefined') return;
  const template = document.createElement('template');
  template.innerHTML = source;
  for (const el of template.content.querySelectorAll('*')) {
    if (!/^(?:x-dc|section|header|main|nav|article|footer|aside|button|figure|figcaption|div|span|h[1-6]|p|br|hr|ul|ol|li|b|i|strong|em|small|a|pre|code|blockquote|table|thead|tbody|tr|t[dh]|img|svg|g|path|circle|rect|line|ellipse|polygon|polyline|text|tspan)$/i.test(el.localName)) {
      el.remove();
      continue;
    }
    for (const attr of [...el.attributes]) {
      if (el.localName === 'img' && attr.name === 'src' && /^data:image\/(png|jpe?g|webp);base64,/i.test(attr.value)) continue;
      if (!/^(?:style|width|height|viewBox|d|x|y|x[12]|y[12]|cx|cy|r|rx|ry|points|fill|stroke|stroke-width|transform|alt|data-hide|data-text)$/.test(attr.name)
        || /url\s*\(|image-set|\\|\/\*|https?:/i.test(attr.value)) el.removeAttributeNode(attr);
    }
    if (el.localName === 'img' && !el.hasAttribute('src')) el.remove();
  }
  if (!template.content.textContent?.trim() && !template.content.querySelector('img,svg,[style]')) return;
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
    <style>${canvas ? '' : SLIDE_BASE_CSS}*{animation:none!important;transition:none!important;box-sizing:border-box}
    body{margin:0;overflow:hidden;background:white;font:16px system-ui}x-dc{display:block}
    .dc-slide-host,.dc-slide-host section,x-dc{width:100vw;height:100vh;margin:0}</style>
    <body class="${canvas ? '' : 'dc-slide-host'}">${template.innerHTML}`;
}

function Still({ source, w, h, canvas, fallback }: { source: string; w: number; h: number; canvas: boolean; fallback: ReactNode }) {
  const doc = useMemo(() => documentFor(source, canvas), [source, canvas]);
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const el = ref.current!;
    const measure = () => setScale(Math.min(el.clientWidth / w, el.clientHeight / h));
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : undefined;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [w, h]);
  return <div ref={ref} style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
    {doc && scale > 0 ? <iframe sandbox="" tabIndex={-1} aria-hidden="true" referrerPolicy="no-referrer" srcDoc={doc}
      style={{ position: 'absolute', width: w, height: h, maxWidth: 'none', maxHeight: 'none', border: 0, transform: `scale(${scale})`, pointerEvents: 'none' }} /> : fallback}
  </div>;
}

function draw(p: Data, fallback: ReactNode = null): ReactNode {
  const still = (source?: string, w = SLIDE_W, h = SLIDE_H, empty = fallback) =>
    text(source) && source.length <= 200_000 && dimension(w) && dimension(h)
      ? <Still source={source} w={w} h={h} canvas={p.kind === 'design'} fallback={empty} /> : empty;
  switch (p.kind) {
    case 'design': {
      const boards = Array.isArray(p.boards) ? p.boards.slice(0, 24).filter(b => Number.isFinite(b?.x) && Number.isFinite(b?.y) && dimension(b.w) && dimension(b.h)) : [];
      return still(p.board?.source, p.board?.w, p.board?.h, boards.length ? <BoardMap compact boards={boards} /> : fallback);
    }
    case 'slides': return still(p.cover?.source, p.cover?.size?.[0], p.cover?.size?.[1]);
    case 'motion': return still(p.still?.source, p.formats?.[0]?.w, p.formats?.[0]?.h);
    case 'dashboard': {
      const sets = Array.isArray(p.datasets) ? p.datasets.filter(text).slice(0, 6) : [];
      return sets.length ? <div style={{ width: '86%' }}><DatasetLine compact />{sets.map((s, i) => <div key={i}>{s}</div>)}</div> : fallback;
    }
    case 'docs': {
      const tabs = Array.isArray(p.tabs) ? p.tabs.slice(0, 6).filter(t => text(t?.title)).map(t => ({ title: t.title, depth: Number.isFinite(t.depth) ? Math.min(4, Math.max(0, t.depth)) : 0 })) : [];
      const excerpt = text(p.excerpt) ? p.excerpt.slice(0, 160) : '';
      return tabs.length || excerpt ? <div lang={text(p.lang) ? p.lang : undefined} style={{ width: '86%', paddingTop: 14, alignSelf: 'start', overflowWrap: 'anywhere' }}>
        <Outline compact p={{ ...p, tabs }} />{excerpt}
      </div> : fallback;
    }
    case 'design-system': {
      const g = p.glance;
      const colors = [...new Set([...(Array.isArray(p.colors) ? p.colors : []), g?.accent, g?.ink, g?.surface, g?.paper].filter(color))].slice(0, 6);
      return colors.length ? <div style={{ width: '100%', height: '100%', display: 'grid', alignContent: 'center', backgroundColor: color(g?.paper) ? g.paper : undefined, color: color(g?.ink) ? g.ink : undefined }}>
        <div style={{ marginLeft: '8%', fontSize: 32 }}>Aa</div>
        <div style={{ display: 'flex', gap: 6, margin: '0 8%' }}>{colors.map(c => <span key={c} style={{ backgroundColor: c, width: 32, height: 32 }} />)}</div>
      </div> : fallback;
    }
    default: return fallback;
  }
}

/** Decorative content only. The host owns the card, size, visibility and all I/O. */
export function ProjectPreview({ kind, preview, fallback = null }: ProjectPreviewProps) {
  const p = preview as Data | undefined;
  return <div aria-hidden="true" style={{ position: 'relative', width: '100%', height: '100%', display: 'grid', gridTemplate: '100% / 100%', placeItems: 'center', overflow: 'hidden', pointerEvents: 'none' }}>
    {p && p.kind === kind ? draw(p, fallback) : fallback}
  </div>;
}
