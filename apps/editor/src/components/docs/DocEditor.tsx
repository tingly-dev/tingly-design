import { useEffect, useMemo, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { isFileDocProject, isLinkedPicture, quoteAt, tabFile } from '@dc/core';
import { display, openPane, toast, useStore } from '../../store';
import { api, canCallApi } from '../../api';
import { portalContainer } from '../../sdk/runtime';
import { followDocLink, takeDocReveal, useComments, useDocs, threadsOf, docFocus } from './docs';
import { useTranslation } from 'react-i18next';
import { CommentMarks, commentsKey, docText, KeptSelection } from './docText';
import { revealInEditor } from './docEditing';
import { useMarkdownEditor, type MarkdownHost } from './markdownSurface';
import { loadTab, useDocSave } from './useDocTab';
import { DocPointers } from './DocPointers';
import { PagePicker } from '../PagePicker';
import { LinkedPanel } from '../panel/panes/LinkedPanel';
import { linkPick } from '../../linkedPages';

/**
 * A doc project's tab: the shared Markdown surface (`markdownSurface.tsx`) with the project's own
 * parts — the tab's saving and reloading, pictures kept in `uploads/` and drawn from the project,
 * tab links, comments, live pointers and linked pages.
 */

/** The editor of the open tab, for the toolbar and the outline. */
export const docEditor: { current: Editor | null } = { current: null };

/** Show images written relative to the tab file from the project's raw files. */
export function imageSrc(src: string): string {
  const project = useStore.getState().project;
  if (!project || /^(https?:|data:|blob:)/.test(src)) return src;
  // a Markdown file opened on its own: a picture is written relative to the file, and served from its folder
  if (isFileDocProject(project)) return api.rawBase(project) + 'tabs/' + src.replace(/^\.\//, '');
  const rel = src.replace(/^\.\.\//, '').replace(/^\.\//, 'tabs/');
  // a linked page's picture is drawn again when its copy is replaced: the address carries the revision
  return api.rawBase(project) + rel + (isLinkedPicture(rel) ? `?v=${useStore.getState().assetRev}` : '');
}

/** A picture into the project's uploads/, written relative to the tab file (tabs/<id>.md). */
export async function uploadToProject(f: File): Promise<string> {
  const project = useStore.getState().project;
  if (!project) throw new Error('no project');
  const up = await api.upload(project, f, 'uploads');
  return '../' + up.path;
}

const onError = (message: string) => toast(message, 'error');

export function DocEditor({ tab }: { tab: string }) {
  const { t } = useTranslation();
  const file = tabFile(tab);
  const source = useStore((s) => display(s, file));
  const comments = useComments();
  const thread = useDocs((s) => s.thread);
  const showResolved = useDocs((s) => s.showResolved);
  const threads = useMemo(() => threadsOf(comments, tab, showResolved), [comments, tab, showResolved]);
  const { synced, timer, flush } = useDocSave(tab, file);
  const [linking, setLinking] = useState(false);
  const rev = useStore((st) => st.assetRev);
  const fileDoc = isFileDocProject(useStore((st) => st.project) ?? '');

  const comment = () => {
    const e = docEditor.current;
    if (!e) return;
    const t = docText(e.state.doc);
    const from = t.offsetAt(e.state.selection.from);
    const to = t.offsetAt(e.state.selection.to);
    if (to <= from) return;
    useDocs.setState({ draft: quoteAt(t.text, from, to), thread: null });
    openPane('comments');
  };

  const host: MarkdownHost = {
    resolveImage: imageSrc,
    // a file opened on its own keeps nothing beside it: no pictures are added to it here
    uploadImage: fileDoc ? undefined : uploadToProject,
    followLink: (href) => followDocLink(href, tab),
    // the slash menu's "A page from another project" opens the picker; the page lands at the cursor
    linkPage: !fileDoc && canCallApi('linkPage') ? () => setLinking(true) : undefined,
    comment,
    imageExtra: (src) => {
      const path = src.replace(/^\.\.\//, '');
      return isLinkedPicture(path) ? <LinkedPanel path={path} compact /> : null;
    },
    handleClick: (view, pos, ev) => {
      const el = ev.target as HTMLElement;
      const id = el.closest?.('[data-thread]')?.getAttribute('data-thread');
      if (!id) return false;
      // lighting the thread redraws its highlight; the cursor goes where the click was first, or it is lost with the old highlight
      if (!ev.shiftKey) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos))));
      useDocs.setState({ thread: id });
      openPane('comments');
      return !ev.shiftKey;
    },
    onError,
    portal: portalContainer,
  };

  const { editor, surface } = useMarkdownEditor({
    host,
    extensions: [CommentMarks, KeptSelection],
    onChange: (e) => {
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => flush(e), 450);
    },
    onBlur: (e) => {
      if (timer.current) flush(e);
    },
  });

  // a linked page's copy was replaced: its picture is asked for again
  useEffect(() => {
    editor?.view.dom.querySelectorAll<HTMLImageElement>('img[data-src]').forEach((img) => {
      const src = img.dataset.src ?? '';
      if (isLinkedPicture(src.replace(/^\.\.\//, ''))) img.src = imageSrc(src);
    });
  }, [rev, editor]);

  // load the tab, and take in what others wrote
  useEffect(() => {
    const e = editor;
    if (!e || source === undefined) return;
    if (source === synced.current) return;
    if (timer.current) {
      // my unsaved words go in first (replayed onto theirs), then the result loads
      flush(e);
      if (synced.current !== null) loadTab(e, synced.current, { synced, threads, thread, tab, file });
      return;
    }
    loadTab(e, source, { synced, threads, thread, tab, file });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, source]);

  useEffect(() => {
    const e = editor;
    if (!e || e.isDestroyed) return;
    e.view.dispatch(e.state.tr.setMeta(commentsKey, { threads, active: thread }).setMeta('addToHistory', false));
  }, [editor, threads, thread]);

  useEffect(() => {
    docEditor.current = editor;
    docFocus.current = () => editor?.commands.focus();
    return () => {
      if (timer.current) flush(editor);
      if (docEditor.current === editor) docEditor.current = null;
      if (docFocus.current) docFocus.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // a search asked for words in the tab already showing: select and show them without waiting for a reload
  useEffect(() => {
    const show = () => {
      const wanted = takeDocReveal(tab);
      if (wanted && editor) requestAnimationFrame(() => revealInEditor(editor, wanted));
    };
    window.addEventListener('dc-doc-reveal', show);
    return () => window.removeEventListener('dc-doc-reveal', show);
  }, [editor, tab]);

  // the lit thread scrolls into view
  useEffect(() => {
    if (!thread) return;
    const el = document.querySelector(`.docbody [data-thread="${CSS.escape(thread)}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [thread]);

  if (!editor) return null;
  return (
    <>
      {surface}
      <DocPointers editor={editor} file={file} />
      {linking && editor && (
        <PagePicker
          kind="docs"
          what={t('linked.picker.what', { kind: t('launcher.kind.docs.name').toLowerCase() })}
          onClose={() => setLinking(false)}
          onPick={async (source, page) => {
            const placed = await linkPick(source, page);
            editor
              .chain()
              .focus()
              .insertContent({ type: 'image', attrs: { src: '../' + placed.path, alt: t('linked.alt', { title: placed.title, project: placed.project }).replace(/[[\]]/g, '') } })
              .run();
            toast(t('linked.toast.placed.doc', { title: placed.title }));
          }}
        />
      )}
    </>
  );
}
