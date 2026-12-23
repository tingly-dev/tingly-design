import { splitContainers, wechatStyles, WECHAT_CONTAINERS, type WechatContainer } from './wechatHtml';
import { docOwnLook, type DocLook } from './docLook';

/**
 * The `::: tip` … `:::` containers, drawn wherever a doc is: the editor's page, the HTML / PDF / PNG exports and the Word file read
 * this module, and the WeChat export keeps its inline styles from the same table (`wechatStyles`). The file stays plain Markdown
 * (two fence lines round ordinary Markdown), so the look is derived from the doc's `DocLook`, never stored (`.design/platform-profile.md` §7).
 * Core carries no wording: a label is passed in by whoever draws.
 */
export { WECHAT_CONTAINERS as DOC_CONTAINERS };
export type DocContainer = WechatContainer;

export const isDocContainer = (v: unknown): v is DocContainer => typeof v === 'string' && (WECHAT_CONTAINERS as readonly string[]).includes(v);

/** The label line of each container, by id; the ones left out have none. */
export type ContainerLabels = Partial<Record<DocContainer, string>>;

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The Markdown with every container turned into a `<div class="dc-box dc-box-<id>" data-label="…">` round its inner Markdown, for a page drawn by `marked`. */
export function containersToHtml(markdown: string, labels: ContainerLabels = {}): string {
  if (!markdown.includes(':::')) return markdown;
  return splitContainers(markdown)
    .map((seg) => (seg.box ? `<div class="dc-box dc-box-${seg.box}" data-label="${esc(labels[seg.box] ?? '')}">\n\n${seg.text}\n\n</div>` : seg.text))
    .join('\n');
}

/** The Markdown with every container as its label (bold) and its inner text, for a Word file, which has no boxes. */
export function containersAsText(markdown: string, labels: ContainerLabels = {}): string {
  if (!markdown.includes(':::')) return markdown;
  return splitContainers(markdown)
    .map((seg) => (seg.box ? `${labels[seg.box] ? `**${labels[seg.box]}**\n\n` : ''}${seg.text}` : seg.text))
    .join('\n');
}

/** The rules that draw a container, for a page whose elements are classed (`.dc-box`): the same values the WeChat export writes inline. */
export function docContainerCss(l: DocLook = docOwnLook(), scope = ''): string {
  const st = wechatStyles(l);
  const at = (sel: string) => (scope ? `${scope} ${sel}` : sel);
  const tone: Record<DocContainer, string> = { card: st.boxCard, center: st.boxCenter, tip: st.boxTip, info: st.boxInfo, warning: st.boxWarning };
  const label = (id: DocContainer) => (id === 'warning' ? (l.dark ? '#fbbf24' : '#b45309') : id === 'info' ? l.link : l.heading);
  let css = `${at('.dc-box')}{${st.box}}${at('.dc-box>:first-child')}{margin-top:0}${at('.dc-box>:last-child')}{margin-bottom:0}`;
  css += `${at('.dc-box::before')}{content:attr(data-label);display:block;${st.boxLabel}}${at('.dc-box[data-label=""]::before')}{display:none}`;
  for (const id of WECHAT_CONTAINERS) css += `${at(`.dc-box-${id}`)}{${tone[id]}}${at(`.dc-box-${id}::before`)}{color:${label(id)}}`;
  return css;
}
