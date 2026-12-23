import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconBold,
  IconCode,
  IconColumnInsertRight,
  IconColumnRemove,
  IconFileTypeCsv,
  IconHighlight,
  IconItalic,
  IconList,
  IconListCheck,
  IconListNumbers,
  IconPhoto,
  IconQuote,
  IconRowInsertBottom,
  IconRowRemove,
  IconSeparatorHorizontal,
  IconStrikethrough,
  IconTable,
  type IconProps,
} from '@tabler/icons-react';
import { useEditor, type Editor } from '@tiptap/react';
import type { AnyExtension } from '@tiptap/core';
import type { EditorView } from '@tiptap/pm/view';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import Highlight from '@tiptap/extension-highlight';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { docLinkTarget } from '@dc/core';
import { DocImage, EditorWithImageControls, pickImage, putPictures, type ImageUpload } from './imageNode';
import { choose, matches, SlashMenu, type SlashAt, type SlashContext } from './SlashMenu';
import { OpenLink, TextColorPicker } from './FormatControls';
import { RichCodeBlock } from './richCode';
import { DocContainerNode } from './containerNode';
import { TextColor } from './textColor';

/**
 * The one Markdown editor (`.design/standalone-markdown.md`): a doc project's tab, a Markdown file opened
 * where it lives and a host's value (`DesignDocument`) are all this surface. It holds no store and makes
 * no request: what differs between them — where a picture is drawn from and kept, which links it follows
 * itself, comments, the page picker — is the `MarkdownHost` the caller passes. Viewer and editor are the
 * same surface; `editable` turns editing off.
 */

export interface MarkdownHost {
  /** the address a picture written in the Markdown is drawn from */
  resolveImage: (src: string) => string;
  /** keeps a picture the person drops, pastes or picks and answers the address to write; absent, pictures cannot be added */
  uploadImage?: ImageUpload;
  /** follows a link the text knows itself (a doc's tab link); true when it did, else the link opens in a new window */
  followLink?: (href: string) => boolean;
  /** opens the picker of a page from another project (a doc project only) */
  linkPage?: () => void;
  /** starts a comment on the selected words (a doc project only) */
  comment?: () => void;
  /** more under a picture's form, for the picture at `src` */
  imageExtra?: (src: string) => ReactNode;
  /** a click in the text the caller handles first (a doc's comment highlight); true when it did */
  handleClick?: (view: EditorView, pos: number, ev: MouseEvent) => boolean;
  /** says that something failed (a picture that could not be kept) */
  onError?: (message: string) => void;
  /** where the picture's form is drawn */
  portal: () => HTMLElement;
}

export interface MarkdownEditorOptions {
  host: MarkdownHost;
  /** false draws the same text read-only: no typing, menus or picture form */
  editable?: boolean;
  /** extensions of the caller's own, after the shared ones (a doc's comment highlights) */
  extensions?: AnyExtension[];
  /** the text changed by the person (not by a load, which carries the `dc-load` meta) */
  onChange?: (e: Editor) => void;
  onBlur?: (e: Editor) => void;
}

const imagesOf = (list?: FileList | null) => [...(list ?? [])].filter((f) => f.type.startsWith('image/'));

/**
 * The editor and what is drawn with it: the formatting bubble, the text with its picture form, and the
 * slash menu. The caller places `surface` and loads text with `setContent(…, { contentType: 'markdown' })`
 * inside a `dc-load` transaction, so a load is never reported as a change.
 */
export function useMarkdownEditor(o: MarkdownEditorOptions): { editor: Editor | null; surface: ReactNode } {
  const { t, i18n } = useTranslation();
  const host = useRef(o.host);
  host.current = o.host;
  const cb = useRef(o);
  cb.current = o;
  const tr = useRef(t);
  tr.current = t;
  const [slash, setSlash] = useState<SlashAt | null>(null);
  const slashRef = useRef(slash);
  slashRef.current = slash;
  const context = (): SlashContext => ({
    locale: i18n.language === 'zh' ? 'zh-CN' : 'en-US',
    upload: host.current.uploadImage,
    onError: host.current.onError,
    linkPage: host.current.linkPage,
  });
  const ctx = useRef(context);
  ctx.current = context;

  const editor = useEditor(
    {
      editable: o.editable !== false,
      extensions: [
        StarterKit.configure({ link: { openOnClick: false, autolink: true }, codeBlock: false }),
        RichCodeBlock,
        DocContainerNode,
        TaskList,
        TaskItem.configure({ nested: true }),
        TableKit.configure({ table: { resizable: false } }),
        Highlight,
        TextColor,
        DocImage.configure({ resolve: (src) => host.current.resolveImage(src) }),
        Placeholder.configure({ placeholder: ({ node }) => (node.type.name === 'heading' ? tr.current('docs.editor.headingPlaceholder') : tr.current('docs.editor.placeholder')) }),
        Markdown.configure({ markedOptions: { gfm: true } }),
        ...(o.extensions ?? []),
      ],
      editorProps: {
        attributes: { class: 'docbody', spellcheck: 'false' },
        handleKeyDown: (_view, ev) => {
          if (!slashRef.current) return false;
          const list = matches(slashRef.current.query, ctx.current(), tr.current);
          if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
            setSlash((s) => (s ? { ...s, index: (s.index + (ev.key === 'ArrowDown' ? 1 : list.length - 1)) % Math.max(1, list.length) } : s));
            return true;
          }
          if (ev.key === 'Enter' && list.length) {
            const e = editorRef.current;
            if (e) choose(e, list[slashRef.current.index % list.length], ctx.current(), () => setSlash(null));
            return true;
          }
          if (ev.key === 'Escape') {
            setSlash(null);
            return true;
          }
          return false;
        },
        // a picture pasted or dropped is kept and shown there; text on the clipboard with it stays text
        handlePaste: (view, ev) => {
          const files = imagesOf(ev.clipboardData?.files);
          const e = editorRef.current;
          const upload = host.current.uploadImage;
          if (!files.length || !e || !upload || !view.editable || ev.clipboardData?.getData('text/plain').trim()) return false;
          void putPictures(e, files, upload, host.current.onError);
          return true;
        },
        handleDrop: (view, ev) => {
          const files = imagesOf(ev.dataTransfer?.files);
          const e = editorRef.current;
          const upload = host.current.uploadImage;
          if (!files.length || !e || !upload || !view.editable) return false;
          ev.preventDefault();
          void putPictures(e, files, upload, host.current.onError, view.posAtCoords({ left: ev.clientX, top: ev.clientY })?.pos);
          return true;
        },
        handleClick: (view, pos, ev) => {
          const el = ev.target as HTMLElement;
          // ⌘-click / Ctrl-click opens the link; a plain click keeps placing the cursor for editing
          if ((ev.metaKey || ev.ctrlKey) && ev.button === 0) {
            const a = el.closest?.('a');
            const href = a?.getAttribute('href');
            if (href && host.current.followLink?.(href)) return true;
            if (a?.href) {
              window.open(a.href, '_blank', 'noopener,noreferrer');
              return true;
            }
          }
          return host.current.handleClick?.(view, pos, ev) ?? false;
        },
      },
      onUpdate: ({ editor: e, transaction }) => {
        if (transaction.getMeta('dc-load')) return;
        cb.current.onChange?.(e);
        updateSlash(e);
      },
      onSelectionUpdate: ({ editor: e }) => updateSlash(e),
      onBlur: ({ editor: e }) => cb.current.onBlur?.(e),
    },
    [],
  );
  const editorRef = useRef(editor);
  editorRef.current = editor;

  const editable = o.editable !== false;
  useEffect(() => {
    if (editor && !editor.isDestroyed && editor.isEditable !== editable) {
      editor.setEditable(editable, false);
      if (!editable) setSlash(null);
    }
  }, [editor, editable]);

  function updateSlash(e: Editor) {
    const { $from, empty } = e.state.selection;
    const text = $from.parent.textContent;
    if (!e.isEditable || !empty || $from.parent.type.name !== 'paragraph' || !text.startsWith('/') || $from.parentOffset !== text.length || text.length > 20) {
      if (slashRef.current) setSlash(null);
      return;
    }
    const c = e.view.coordsAtPos($from.pos);
    setSlash((s) => ({ query: text.slice(1), x: c.left, top: c.top, bottom: c.bottom, index: s?.index ?? 0 }));
  }

  if (!editor) return { editor, surface: null };
  const list = slash ? matches(slash.query, context(), t) : [];
  const surface = (
    <>
      <FormatBubble editor={editor} host={o.host} />
      <EditorWithImageControls editor={editor} extra={o.host.imageExtra} container={o.host.portal} />
      {slash && list.length > 0 && (
        <SlashMenu at={slash}>
          {list.map((i, n) => (
            <button
              key={i.key}
              role="option"
              aria-selected={n === slash.index % list.length}
              onMouseDown={(ev) => {
                ev.preventDefault();
                choose(editor, i, context(), () => setSlash(null));
              }}
            >
              {t(`docs.block.${i.key}`)}
            </button>
          ))}
        </SlashMenu>
      )}
    </>
  );
  return { editor, surface };
}

/** The bubble over selected words: marks, colour, link, and a comment where the host takes one. */
function FormatBubble({ editor, host }: { editor: Editor; host: MarkdownHost }) {
  const { t } = useTranslation();
  return (
    <BubbleMenu editor={editor} options={{ placement: 'top' }} shouldShow={({ editor: e, state }) => !state.selection.empty && e.isEditable && !e.isActive('codeBlock')}>
      <div className="bubble" role="toolbar" aria-label={t('docs.format.label')}>
        <button className={editor.isActive('bold') ? 'on' : ''} onClick={() => editor.chain().focus().toggleBold().run()} aria-label={t('docs.format.bold')}>
          <IconBold size={16} stroke={1.7} aria-hidden="true" />
        </button>
        <button className={editor.isActive('italic') ? 'on' : ''} onClick={() => editor.chain().focus().toggleItalic().run()} aria-label={t('docs.format.italic')}>
          <IconItalic size={16} stroke={1.7} aria-hidden="true" />
        </button>
        <button className={editor.isActive('strike') ? 'on' : ''} onClick={() => editor.chain().focus().toggleStrike().run()} aria-label={t('docs.format.strike')}>
          <IconStrikethrough size={16} stroke={1.7} aria-hidden="true" />
        </button>
        <button className={editor.isActive('code') ? 'on' : ''} onClick={() => editor.chain().focus().toggleCode().run()} aria-label={t('docs.format.inlineCode')}>
          <IconCode size={16} stroke={1.7} aria-hidden="true" />
        </button>
        <button className={editor.isActive('highlight') ? 'on' : ''} onClick={() => editor.chain().focus().toggleHighlight().run()} aria-label={t('docs.format.highlight')}>
          <IconHighlight size={16} stroke={1.7} aria-hidden="true" />
        </button>
        <TextColorPicker editor={editor} />
        <OpenLink editor={editor} follow={host.followLink} />
        <button
          className={editor.isActive('link') ? 'on' : ''}
          aria-label={t('docs.format.link')}
          onClick={() => {
            if (editor.isActive('link')) return void editor.chain().focus().unsetLink().run();
            const href = prompt(t('docs.format.linkPrompt'), 'https://');
            if (href && (/^(https?:|mailto:|\/|#|\.)/.test(href) || docLinkTarget(href))) editor.chain().focus().setLink({ href }).run();
          }}
        >
          {t('docs.format.link')}
        </button>
        {host.comment && (
          <>
            <span className="sep" />
            <button onClick={host.comment} aria-label={t('docs.format.comment')}>
              {t('docs.format.comment')}
            </button>
          </>
        )}
      </div>
    </BubbleMenu>
  );
}

/**
 * The formatting toolbar above the page: undo, block style, marks, lists, table, picture and rule.
 * It follows the editor's transactions itself. `children` are the caller's own controls at its end
 * (a doc's page width); `tableCsv` adds the table's CSV download where exports are shown.
 */
export function MarkdownToolbar({ editor, host, tableCsv, children }: { editor: Editor | null; host: Pick<MarkdownHost, 'uploadImage' | 'onError'>; tableCsv?: (e: Editor) => void; children?: ReactNode }) {
  const { t } = useTranslation();
  const [, force] = useState(0);
  useEffect(() => {
    if (!editor) return;
    const f = () => force((n) => n + 1);
    editor.on('transaction', f);
    return () => {
      editor.off('transaction', f);
    };
  }, [editor]);
  const e = editor;
  if (!e || e.isDestroyed) return <div className="doctools" />;
  const block = e.isActive('heading', { level: 1 }) ? 'h1' : e.isActive('heading', { level: 2 }) ? 'h2' : e.isActive('heading', { level: 3 }) ? 'h3' : e.isActive('codeBlock') ? 'code' : 'p';
  const off = !e.isEditable;
  const b = (label: ReactNode, active: boolean, run: () => void, aria = String(label)) => (
    <button className={active ? 'on' : ''} aria-pressed={active} aria-label={aria} title={aria} disabled={off} onMouseDown={(ev) => ev.preventDefault()} onClick={run}>
      {label}
    </button>
  );
  const i = (I: ComponentType<IconProps>) => <I size={16} stroke={1.7} aria-hidden="true" />;
  return (
    <div className="doctools" role="toolbar" aria-label={t('docs.toolbar.label')}>
      {b(i(IconArrowBackUp), false, () => e.chain().focus().undo().run(), t('common.undo'))}
      {b(i(IconArrowForwardUp), false, () => e.chain().focus().redo().run(), t('common.redo'))}
      <span className="sep" />
      <select
        aria-label={t('docs.toolbar.blockStyle')}
        value={block}
        disabled={off}
        onChange={(ev) => {
          const v = ev.target.value;
          const c = e.chain().focus();
          if (v === 'p') c.setParagraph().run();
          else if (v === 'code') c.setCodeBlock().run();
          else c.setHeading({ level: Number(v[1]) as 1 | 2 | 3 }).run();
        }}
      >
        <option value="p">{t('docs.block.p')}</option>
        <option value="h1">{t('docs.block.h1')}</option>
        <option value="h2">{t('docs.block.h2')}</option>
        <option value="h3">{t('docs.block.h3')}</option>
        <option value="code">{t('docs.block.code')}</option>
      </select>
      <span className="sep" />
      {b(i(IconBold), e.isActive('bold'), () => e.chain().focus().toggleBold().run(), t('docs.format.bold'))}
      {b(i(IconItalic), e.isActive('italic'), () => e.chain().focus().toggleItalic().run(), t('docs.format.italic'))}
      {b(i(IconStrikethrough), e.isActive('strike'), () => e.chain().focus().toggleStrike().run(), t('docs.format.strike'))}
      <span className="sep" />
      {b(i(IconList), e.isActive('bulletList'), () => e.chain().focus().toggleBulletList().run(), t('docs.block.ul'))}
      {b(i(IconListNumbers), e.isActive('orderedList'), () => e.chain().focus().toggleOrderedList().run(), t('docs.block.ol'))}
      {b(i(IconListCheck), e.isActive('taskList'), () => e.chain().focus().toggleTaskList().run(), t('docs.block.todo'))}
      {b(i(IconQuote), e.isActive('blockquote'), () => e.chain().focus().toggleBlockquote().run(), t('docs.block.quote'))}
      <span className="sep" />
      {b(i(IconTable), false, () => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), t('docs.block.table'))}
      {e.isActive('table') && (
        <>
          {b(i(IconRowInsertBottom), false, () => e.chain().focus().addRowAfter().run(), t('docs.toolbar.rowBelow'))}
          {b(i(IconColumnInsertRight), false, () => e.chain().focus().addColumnAfter().run(), t('docs.toolbar.colRight'))}
          {b(i(IconRowRemove), false, () => e.chain().focus().deleteRow().run(), t('docs.toolbar.deleteRow'))}
          {b(i(IconColumnRemove), false, () => e.chain().focus().deleteColumn().run(), t('docs.toolbar.deleteCol'))}
          {tableCsv && b(i(IconFileTypeCsv), false, () => tableCsv(e), t('docs.toolbar.tableCsv'))}
        </>
      )}
      {host.uploadImage && b(i(IconPhoto), false, () => pickImage(e, host.uploadImage!, host.onError), t('docs.block.image'))}
      {b(i(IconSeparatorHorizontal), false, () => e.chain().focus().setHorizontalRule().run(), t('docs.block.hr'))}
      {children && <span className="sep" />}
      {children}
    </div>
  );
}
