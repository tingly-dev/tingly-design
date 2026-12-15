import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Editor } from '@tiptap/react';
import { IconExternalLink, IconTypography, IconX } from '@tabler/icons-react';
import { DOC_COLOR_NAMES } from '@dc/core';
import { followDocLink } from './docs';

/**
 * The doc toolbar's two controls that follow the selection: open the link the selection is in, and
 * colour the selected words from the doc's palette. They subscribe to the editor themselves, since
 * the editor does not re-render on selection moves; `DocEditor.tsx` draws them.
 */

/** Opens the link the selection is in; visible only while a link is, so it subscribes itself (the editor does not re-render on selection moves). */
export function OpenLink({ editor, tab }: { editor: Editor; tab: string }) {
  const { t } = useTranslation();
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    editor.on('transaction', f);
    return () => {
      editor.off('transaction', f);
    };
  }, [editor]);
  if (!editor.isActive('link')) return null;
  return (
    <button
      aria-label={t('docs.format.openLink')}
      title={t('docs.format.openLink')}
      onClick={() => {
        const href = editor.getAttributes('link').href;
        if (href && !followDocLink(String(href), tab)) window.open(String(href), '_blank', 'noopener,noreferrer');
      }}
    >
      <IconExternalLink size={16} stroke={1.7} aria-hidden="true" />
    </button>
  );
}

/** Colours the selected words from the doc's palette (names, drawn with theme tokens); subscribes itself like `OpenLink`. */
export function TextColorPicker({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [, force] = useState(0);
  useEffect(() => {
    const f = ({ transaction }: { transaction: { selectionSet: boolean } }) => {
      if (transaction.selectionSet) setOpen(false);
      force((n) => n + 1);
    };
    editor.on('transaction', f);
    return () => {
      editor.off('transaction', f);
    };
  }, [editor]);
  const { from, to } = editor.state.selection;
  const anyColor = editor.state.doc.rangeHasMark(from, to, editor.schema.marks.textColor);
  const current = editor.isActive('textColor') ? (editor.getAttributes('textColor').color as string) : null;
  return (
    <>
      <button className={open || anyColor ? 'on' : ''} aria-expanded={open} aria-label={t('docs.format.color')} title={t('docs.format.color')} onClick={() => setOpen(!open)}>
        <IconTypography size={16} stroke={1.7} aria-hidden="true" />
        <span className="swatchbar" data-color={current ?? undefined} />
      </button>
      {open && (
        <span className="swatches" role="group" aria-label={t('docs.format.color')}>
          {DOC_COLOR_NAMES.map((c) => (
            <button
              key={c}
              className={`swatch${current === c ? ' on' : ''}`}
              data-color={c}
              aria-label={t(`docs.color.${c}`)}
              title={t(`docs.color.${c}`)}
              onClick={() => {
                if (current === c) editor.chain().focus().unsetTextColor().run();
                else editor.chain().focus().setTextColor(c).run();
                setOpen(false);
              }}
            />
          ))}
          <button
            aria-label={t('docs.color.clear')}
            title={t('docs.color.clear')}
            disabled={!anyColor}
            onClick={() => {
              editor.chain().focus().unsetTextColor().run();
              setOpen(false);
            }}
          >
            <IconX size={14} stroke={1.7} aria-hidden="true" />
          </button>
        </span>
      )}
    </>
  );
}
