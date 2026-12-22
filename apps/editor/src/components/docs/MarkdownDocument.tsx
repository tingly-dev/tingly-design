import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { Editor } from '@tiptap/react';
import { isAbsoluteAsset, joinFrontMatter, mergeBlocks, splitFrontMatter } from '@dc/core';
import { MarkdownToolbar, useMarkdownEditor, type MarkdownHost } from './markdownSurface';

/**
 * One Markdown text as a controlled document (`.design/standalone-markdown.md`): `value` in, `onChange`
 * out, `readOnly` for the viewer. A file opened on its own (`MarkdownFileApp`) and a host's value
 * (`DesignDocument`, the SDK) draw this; a doc project's tab draws the same surface with its project
 * parts (`DocEditor`). Front matter at the top stays out of the editor and comes back unchanged, and
 * like a doc tab every block the person did not change keeps its own bytes (core's `mergeBlocks`).
 * No store and no request.
 */

export interface MarkdownDocumentProps {
  value: string;
  /** a new number loads `value` again even when it is the same text (the file on disk taken back after edits) */
  revision?: number;
  /** the person changed the text: the whole Markdown, front matter included */
  onChange?: (markdown: string) => void;
  /** ⌘S / Ctrl+S with the text as it is now */
  onSave?: (markdown: string) => void;
  readOnly?: boolean;
  /** the address a picture written relative to the text is drawn from; absent, it is drawn as written */
  resolveAsset?: (src: string) => string;
  /** keeps a picture the person adds and answers the address to write; absent, pictures cannot be added */
  uploadImage?: (file: File) => Promise<string>;
  onError?: (message: string) => void;
  /** the formatting toolbar above the page (default on; never while read-only) */
  toolbar?: boolean;
  /** drawn at the toolbar's end */
  toolbarEnd?: ReactNode;
  /** where the picture form is drawn */
  portal: () => HTMLElement;
  /** the editor, once there, for a caller that needs to focus it */
  onReady?: (editor: Editor) => void;
  className?: string;
  style?: CSSProperties;
}

export function MarkdownDocument(p: MarkdownDocumentProps) {
  const props = useRef(p);
  props.current = p;
  /** the front matter the current text started with, put back on every change */
  const front = useRef('');
  /** the body as last loaded or reported, which the editor's Markdown is merged onto */
  const body = useRef('');
  /** the Markdown last loaded or reported: a `value` equal to it is our own echo, not new text */
  const known = useRef<string | null>(null);
  const loadedRevision = useRef<number | undefined>(undefined);

  const emit = (e: Editor) => {
    body.current = mergeBlocks(body.current, e.getMarkdown());
    const text = joinFrontMatter(front.current, body.current);
    known.current = text;
    return text;
  };

  const host: MarkdownHost = {
    resolveImage: (src) => (!src || isAbsoluteAsset(src) || !props.current.resolveAsset ? src : props.current.resolveAsset(src)),
    uploadImage: p.uploadImage ? (f) => props.current.uploadImage!(f) : undefined,
    onError: (m) => props.current.onError?.(m),
    portal: p.portal,
  };
  const { editor, surface } = useMarkdownEditor({
    host,
    editable: !p.readOnly,
    onChange: (e) => props.current.onChange?.(emit(e)),
  });

  // new text from outside (the first value, a reload, a host's own change) loads in place
  useEffect(() => {
    if (!editor || editor.isDestroyed || (p.value === known.current && p.revision === loadedRevision.current)) return;
    loadedRevision.current = p.revision;
    const { front: f, body: b } = splitFrontMatter(p.value);
    front.current = f;
    body.current = b;
    known.current = p.value;
    editor
      .chain()
      .setMeta('dc-load', true)
      .setMeta('addToHistory', false)
      .setContent(b, { contentType: 'markdown', emitUpdate: false })
      // the cursor at the top: a text ending in a picture would otherwise leave that picture selected
      .setTextSelection(0)
      .run();
  }, [editor, p.value, p.revision]);

  useEffect(() => {
    if (editor) props.current.onReady?.(editor);
  }, [editor]);

  const keys = (ev: KeyboardEvent) => {
    if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      const e = editor;
      if (e && props.current.onSave) props.current.onSave(emit(e));
    }
  };

  const toolbar = p.toolbar !== false && !p.readOnly;
  return (
    <div className={`mddoc docmain${p.className ? ' ' + p.className : ''}`} style={p.style} data-readonly={p.readOnly ? '' : undefined} onKeyDownCapture={keys}>
      {toolbar && (
        <MarkdownToolbar editor={editor} host={host}>
          {p.toolbarEnd}
        </MarkdownToolbar>
      )}
      <div className="docscroll">
        <div className="docpage">{surface}</div>
      </div>
    </div>
  );
}
