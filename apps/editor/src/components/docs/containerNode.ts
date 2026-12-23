import { Node } from '@tiptap/core';
import { isDocContainer, splitContainers, type DocContainer } from '@dc/core';
import { t } from '../../i18n';

/**
 * A `::: tip` … `:::` container as a block of its own in the editor (`.design/platform-profile.md` §7): the same container the
 * WeChat export and the other exports draw, so the page shows the box it will publish. In the file it stays two fence lines round
 * plain Markdown; the node's `kind` is the word after `:::`. Core finds the containers (`splitContainers`), this only
 * turns one into a node and back. Viewer and editor are one surface: a read-only page draws the same node.
 */
export const containerLabel = (kind: DocContainer): string => (kind === 'tip' || kind === 'info' || kind === 'warning' ? t(`docs.wechat.box.${kind}`) : '');

export const DocContainerNode = Node.create({
  name: 'container',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return { kind: { default: 'tip', parseHTML: (el) => el.getAttribute('data-box') ?? 'tip', rendered: false } };
  },
  parseHTML() {
    return [{ tag: 'div[data-box]' }];
  },
  renderHTML({ node }) {
    const kind = String(node.attrs.kind);
    return ['div', { class: `dc-box dc-box-${kind}`, 'data-box': kind, 'data-label': isDocContainer(kind) ? containerLabel(kind) : '' }, 0];
  },
  markdownTokenName: 'container',
  markdownTokenizer: {
    name: 'container',
    level: 'block',
    start: (src: string) => src.search(/^:::[ \t]*[a-z]+[ \t]*$/m),
    tokenize(src, _tokens, lexer) {
      const first = splitContainers(src)[0];
      if (!first?.box || !src.startsWith(first.raw)) return undefined;
      return { type: 'container', raw: first.raw, kind: first.box, tokens: lexer.blockTokens(first.text) } as never;
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.createNode('container', { kind: (token as { kind?: string }).kind ?? 'tip' }, helpers.parseChildren(token.tokens ?? []));
  },
  renderMarkdown(node, helpers) {
    return `::: ${String(node.attrs?.kind ?? 'tip')}\n${helpers.renderChildren(node.content ?? [], '\n\n')}\n:::`;
  },
});
