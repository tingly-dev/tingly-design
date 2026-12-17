import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { findQuote, isTabNote, type DocThread } from '@dc/core';
import { useDocs } from './docs';

/**
 * A tab's text as one string (text blocks joined by newlines), with the
 * way back and forth to document positions: comments anchor to words in it,
 * and a selection survives a reload through it.
 */
export interface DocText {
  text: string;
  offsetAt(pos: number): number;
  posAt(offset: number): number;
}

export function docText(doc: PMNode): DocText {
  const segs: { off: number; pos: number; len: number }[] = [];
  let text = '';
  let first = true;
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      if (!first) text += '\n';
      first = false;
    }
    if (node.isText) {
      segs.push({ off: text.length, pos, len: node.text!.length });
      text += node.text;
    }
    return true;
  });
  return {
    text,
    offsetAt(pos) {
      let best = 0;
      for (const s of segs) {
        if (pos < s.pos) break;
        best = s.off + Math.min(pos - s.pos, s.len);
      }
      return best;
    },
    posAt(off) {
      let best = segs.length ? segs[0].pos : 1;
      for (const s of segs) {
        if (off < s.off) break;
        best = s.pos + Math.min(off - s.off, s.len);
      }
      return best;
    },
  };
}

interface CommentsState {
  threads: DocThread[];
  active: string | null;
  deco: DecorationSet;
}

export const commentsKey = new PluginKey<CommentsState>('dc-comments');

function decorate(doc: PMNode, threads: DocThread[], active: string | null): DecorationSet {
  if (!threads.length) return DecorationSet.empty;
  const t = docText(doc);
  const out: Decoration[] = [];
  for (const th of threads) {
    if (isTabNote(th)) continue;
    const at = findQuote(t.text, th);
    if (!at) continue;
    const from = t.posAt(at.from);
    const to = t.posAt(at.to);
    if (to <= from) continue;
    out.push(Decoration.inline(from, to, { class: `cmark${th.id === active ? ' on' : ''}${th.resolved ? ' done' : ''}`, 'data-thread': th.id }));
  }
  return DecorationSet.create(doc, out);
}

/** Highlights the words each comment thread is pinned to. Fed threads through a transaction's meta. */
export const CommentMarks = Extension.create({
  name: 'dcComments',
  addProseMirrorPlugins() {
    return [
      new Plugin<CommentsState>({
        key: commentsKey,
        state: {
          init: (): CommentsState => ({ threads: [], active: null, deco: DecorationSet.empty }),
          apply(tr, value) {
            const meta = tr.getMeta(commentsKey) as { threads: DocThread[]; active: string | null } | undefined;
            if (meta) return { ...meta, deco: decorate(tr.doc, meta.threads, meta.active) };
            if (tr.docChanged) return { ...value, deco: decorate(tr.doc, value.threads, value.active) };
            return value;
          },
        },
        props: {
          decorations(state) {
            return commentsKey.getState(state)?.deco ?? null;
          },
        },
        // the rail says which threads lost their words: told after each change, only when the list changes
        view: () => ({
          update(view, prev) {
            const s = commentsKey.getState(view.state);
            if (!s || (prev.doc === view.state.doc && commentsKey.getState(prev)?.threads === s.threads)) return;
            const t = docText(view.state.doc).text;
            const lost = s.threads.filter((th) => !isTabNote(th) && !findQuote(t, th)).map((th) => th.id);
            const was = useDocs.getState().unpinned;
            if (lost.length !== was.length || lost.some((id, n) => id !== was[n])) useDocs.setState({ unpinned: lost });
          },
          destroy() {
            useDocs.setState({ unpinned: [] });
          },
        }),
      }),
    ];
  },
});

const keptKey = new PluginKey<boolean>('dc-kept-selection');

/** The words a selection covers, as the request bar's head quotes them and `docsViewContext` sends them. */
export const pickedText = (state: { doc: PMNode; selection: { from: number; to: number } }) => {
  const { from, to } = state.selection;
  return from === to ? '' : state.doc.textBetween(from, to, '\n').trim();
};

/**
 * Keeps the selected words lit while the keyboard is elsewhere (the request bar's box): the browser
 * stops drawing a selection the moment its editor loses focus, which made a request's words look
 * dropped. Also tells the docs state which words are selected, for the request bar's head.
 */
export const KeptSelection = Extension.create({
  name: 'dcKeptSelection',
  addProseMirrorPlugins() {
    return [
      new Plugin<boolean>({
        key: keptKey,
        // true while the editor does not have the keyboard
        state: {
          init: () => false,
          apply: (tr, blurred) => (tr.getMeta(keptKey) as boolean | undefined) ?? blurred,
        },
        props: {
          decorations(state) {
            const { from, to, empty } = state.selection;
            if (!keptKey.getState(state) || empty) return null;
            return DecorationSet.create(state.doc, [Decoration.inline(from, to, { class: 'kept-sel' })]);
          },
          handleDOMEvents: {
            focus(view) {
              if (keptKey.getState(view.state)) view.dispatch(view.state.tr.setMeta(keptKey, false).setMeta('addToHistory', false));
              return false;
            },
            blur(view) {
              if (!keptKey.getState(view.state)) view.dispatch(view.state.tr.setMeta(keptKey, true).setMeta('addToHistory', false));
              return false;
            },
          },
        },
        view: (view) => {
          const tell = (words: string) => {
            if (useDocs.getState().picked !== words) useDocs.setState({ picked: words });
          };
          // the view can be made while React renders the editor: tell the store after that render
          queueMicrotask(() => {
            if (!view.isDestroyed) tell(pickedText(view.state));
          });
          return {
            update(v, prev) {
              if (prev.selection.eq(v.state.selection) && prev.doc === v.state.doc) return;
              tell(pickedText(v.state));
            },
            destroy() {
              tell('');
            },
          };
        },
      }),
    ];
  },
});
