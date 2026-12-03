import type { XElement, XNode } from '../../model';

/**
 * Page-model nodes back to markup. SVG is the one place a node has to become
 * text again: a pattern tile is a CSS background image, and a fallback that
 * cannot be HTML/CSS is drawn as a picture. Nothing here reads the DOM.
 */

const escapeTextXml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttrXml = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** One model element as markup; text keeps its whitespace. */
export function xMarkup(n: XNode): string {
  if (n.kind === 'text') return escapeTextXml(n.text);
  const attrs = n.attrs
    .filter(([k]) => k !== 'data-dc-import' && !k.startsWith('data-dc-'))
    .map(([k, v]) => ` ${k}="${escapeAttrXml(v)}"`)
    .join('');
  const style = n.style ? ` style="${escapeAttrXml(n.style)}"` : '';
  const inner = n.children.map(xMarkup).join('');
  return `<${n.tag}${attrs}${style}>${inner}</${n.tag}>`;
}

/** A standalone SVG document for a fallback element, sized in px. */
export function svgMarkup(root: XElement, width: number, height: number, viewBox?: string): string {
  const inner = root.children.map(xMarkup).join('');
  const vb = viewBox ?? (root.tag === 'svg' ? root.attrs.find(([k]) => k === 'viewBox')?.[1] : undefined) ?? `0 0 ${width} ${height}`;
  const preserve = root.attrs.find(([k]) => k === 'preserveAspectRatio')?.[1] ?? 'xMidYMid meet';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${escapeAttrXml(vb)}" preserveAspectRatio="${escapeAttrXml(preserve)}">${inner}</svg>`;
}
