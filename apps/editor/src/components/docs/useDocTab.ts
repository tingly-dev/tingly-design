import { useCallback, useRef, type MutableRefObject } from 'react';
import type { Editor } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';
import { joinFrontMatter, splitFrontMatter } from '@dc/core';
import { display, useStore } from '../../store';
import { saveTab, takeDocReveal, threadsOf } from './docs';
import { commentsKey, docText } from './docText';
import { revealInEditor } from './docEditing';
import { hasLanding, placeLanding } from '../../pointers';

/**
 * A doc tab's state and saving, and the loading of text someone else wrote. The save timer and the
 * "what was last loaded or saved" mark live together; `loadTab`
 * brings in a new source and keeps the cursor's place. `DocEditor.tsx` keeps the effects and their
 * order, so when a save and a reload happen relative to each other is unchanged.
 */

export interface DocSave {
  /** the Markdown the editor's content was loaded from or last saved as */
  synced: MutableRefObject<string | null>;
  timer: MutableRefObject<number>;
  flush: (e: Editor | null) => void;
}

export function useDocSave(tab: string, file: string): DocSave {
  const synced = useRef<string | null>(null);
  const timer = useRef(0);
  const flush = useCallback(
    (e: Editor | null) => {
      clearTimeout(timer.current);
      timer.current = 0;
      if (!e || e.isDestroyed) return;
      // front matter at the top of the file is not the editor's: it goes back as it was (core's splitFrontMatter)
      const front = splitFrontMatter(display(useStore.getState(), file) ?? '').front;
      synced.current = saveTab(tab, joinFrontMatter(front, e.getMarkdown()), undefined, synced.current ?? undefined);
    },
    [tab, file],
  );
  return { synced, timer, flush };
}

/** Load `source` into the editor, keeping the cursor's place when it has focus and landing a pointer where someone else changed it. */
export function loadTab(e: Editor, source: string, opts: { synced: MutableRefObject<string | null>; threads: ReturnType<typeof threadsOf>; thread: string | null; tab: string; file: string }): void {
  const { synced, threads, thread, tab, file } = opts;
  const focused = e.isFocused;
  const was = e.state.doc;
  const t = docText(e.state.doc);
  const sel = { from: t.offsetAt(e.state.selection.from), to: t.offsetAt(e.state.selection.to) };
  e.chain()
    .setMeta('dc-load', true)
    .setMeta('addToHistory', synced.current !== null ? true : false)
    .setContent(splitFrontMatter(source).body, { contentType: 'markdown', emitUpdate: false })
    .run();
  synced.current = source;
  // someone else wrote this: their pointer lands on the first top-level block that changed
  if (hasLanding(file, source)) {
    const at = was.content.findDiffStart(e.state.doc.content);
    const doc = e.state.doc;
    placeLanding(file, source, at === null || !doc.childCount ? null : Math.min(doc.resolve(Math.min(at, doc.content.size)).index(0), doc.childCount - 1));
  }
  // A picture's form put its own selection back (imageNode.tsx): a caret would close it, so leave that selection alone
  if (focused && !(e.state.selection instanceof NodeSelection)) {
    const n = docText(e.state.doc);
    const size = e.state.doc.content.size;
    e.commands.setTextSelection({ from: Math.min(n.posAt(sel.from), size), to: Math.min(n.posAt(sel.to), size) });
  }
  // comments may need placing again
  e.view.dispatch(e.state.tr.setMeta(commentsKey, { threads, active: thread }).setMeta('addToHistory', false));
  // a search asked for words in this tab: now that its text is in, select and show them
  const wanted = takeDocReveal(tab);
  if (wanted) requestAnimationFrame(() => revealInEditor(e, wanted));
}
