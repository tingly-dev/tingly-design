import { useLayoutEffect, useMemo, useState, type CSSProperties } from 'react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { I18N_OPTIONS } from '@dc/i18n';
import { resolve } from '@dc/editor-kit/theme';
import { MarkdownDocument } from '../components/docs/MarkdownDocument';

/**
 * `tingly-design/react/document`: the doc editor for one Markdown value the host owns
 * (`.design/standalone-markdown.md`, `.design/react-sdk.md`). The same Markdown surface a doc
 * project's tab and a file opened on its own use, with no project, no backend, no Portal and no editor
 * store: the host passes the text in and takes it back. Pictures written relative to the text go
 * through `resolveAsset`; a picture the person adds goes through `uploadImage`, and without it none
 * can be added. Styles come from `tingly-design/styles.css`, scoped to this element.
 */
export interface DesignDocumentProps {
  /** the Markdown; a value other than the last one reported loads in place */
  value: string;
  /** the person changed the text: the whole Markdown, front matter included */
  onChange?(markdown: string): void;
  /** ⌘S / Ctrl+S, with the Markdown as it is now */
  onSave?(markdown: string): void;
  /** the same document, read-only: no typing, toolbar or menus */
  readOnly?: boolean;
  /** the address a picture written relative to the text (`img/a.png`) is drawn from; web, `data:` and `blob:` addresses are drawn as written */
  resolveAsset?(src: string): string;
  /** keep a picture the person drops, pastes or picks, and answer the address to write in the Markdown */
  uploadImage?(file: File): Promise<string>;
  /** told when something fails, such as `uploadImage` */
  onError?(message: string): void;
  language?: 'en' | 'zh';
  theme?: 'light' | 'dark';
  /** the formatting toolbar above the page (default on) */
  toolbar?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function DesignDocument({ language = 'en', theme = 'light', className, style, ...props }: DesignDocumentProps) {
  const [portals, setPortals] = useState<HTMLDivElement>();
  const i18n = useMemo(() => {
    const instance = createInstance();
    void instance.init({ ...I18N_OPTIONS, lng: language });
    return instance;
  }, [language]);
  const look = useMemo(() => {
    const r = resolve(theme);
    return Object.fromEntries(Object.entries(r.tokens).map(([k, v]) => [`--${k}`, v])) as CSSProperties;
  }, [theme]);
  // the picture form is drawn on the body (the page may sit in a transformed column), inside the SDK's style scope
  useLayoutEffect(() => {
    const node = document.createElement('div');
    node.dataset.designPortals = '';
    node.style.display = 'contents';
    document.body.append(node);
    setPortals(node);
    return () => node.remove();
  }, []);
  useLayoutEffect(() => {
    if (!portals) return;
    portals.dataset.scheme = theme;
    for (const [k, v] of Object.entries(look)) portals.style.setProperty(k, String(v));
  }, [portals, look, theme]);
  return (
    <I18nextProvider i18n={i18n}>
      <div data-design-editor="" data-design-document="" data-scheme={theme} className={className} style={{ display: 'flex', minHeight: 0, ...look, colorScheme: theme, ...style }}>
        {portals && <MarkdownDocument {...props} portal={() => portals} />}
      </div>
    </I18nextProvider>
  );
}
