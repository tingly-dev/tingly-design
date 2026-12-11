import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { classifyLink, isSafeLinkUrl, readLinkTarget, slideFile, type DcElement, type HumanOp } from '@dc/core';
import { canvasOf, display, slideIds, toast, useStore } from '../../../store';
import { editElement } from '../../../editEngine';
import { slideTitle } from '../../slides/slides';
import { Field, Row, Select } from '../fields';
import { NoneI } from '../../icons';
import { SidebarSection } from '../../../ui/sidebar';

const EXTERNAL = '__url';
const BROKEN = '__broken';

/**
 * "Link to" on a selected element (`.design/prototype-links.md`): an artboard
 * of this canvas, another slide of this deck, or an http(s)/mailto URL. One
 * attribute (`data-goto`; an `<a>` keeps its `href`), so a change or clear is
 * one undo. A target that no longer exists is shown as broken and can be
 * replaced; a URL whose scheme is not allowed is refused before it is written.
 */
export function PrototypeLinkRow({ file, el }: { file: string; el: DcElement }) {
  const { t } = useTranslation();
  const kind = useStore((s) => s.kind);
  // re-read the index when any file changes; never return a parsed object from the selector (a fresh object each call re-renders forever)
  useStore((s) => s.files);
  const slides = kind === 'slides';
  const linkKind: 'slides' | 'design' = slides ? 'slides' : 'design';
  const pages: { id: string; label: string }[] = slides
    ? slideIds(useStore.getState()).map((id, i) => ({
        id,
        label: `${i + 1}. ${slideTitle(display(useStore.getState(), slideFile(id)), id)}`,
      }))
    : kind === 'design'
      ? (() => {
          const canvas = canvasOf(useStore.getState());
          return canvas.order.map((f) => ({ id: f, label: canvas.boards[f]?.title || f }));
        })()
      : [];

  const raw = readLinkTarget(el);
  const link = classifyLink(raw, pages.map((p) => p.id), linkKind, file);
  const [external, setExternal] = useState(link?.kind === 'url');
  const [url, setUrl] = useState(link?.kind === 'url' ? link.url : '');

  const value = !raw ? '' : link?.kind === 'page' ? link.page : link?.kind === 'url' ? EXTERNAL : BROKEN;

  const write = (v: string | null) => {
    const tid = el.tid;
    // an <a> keeps a real href (better for the exported HTML); any other element carries data-goto
    const ops: HumanOp[] =
      el.tag === 'a'
        ? [
            { kind: 'attr', tid, name: 'href', value: v },
            { kind: 'attr', tid, name: 'data-goto', value: null },
          ]
        : [{ kind: 'attr', tid, name: 'data-goto', value: v }];
    editElement(file, ops);
  };
  const clear = () => {
    write(null);
    setExternal(false);
    setUrl('');
  };
  const commitUrl = (v: string) => {
    const s = v.trim();
    setUrl(s);
    if (!s) return clear();
    if (!isSafeLinkUrl(s)) return toast(t('prototype.invalidScheme'));
    write(s);
  };

  return (
    <SidebarSection dense className="sec" title={t('prototype.linkTo')}>
      <Row label={t('prototype.target')}>
        <Select
          value={value}
          options={[
            { value: '', label: t('prototype.none') },
            { value: EXTERNAL, label: t('prototype.external') },
            ...(link?.kind === 'invalid' ? [{ value: BROKEN, label: t('prototype.brokenOption', { target: raw }) }] : []),
            ...pages.map((p) => ({ value: p.id, label: p.label })),
          ]}
          onChange={(v) => {
            if (v === '') return clear();
            if (v === EXTERNAL) return setExternal(true);
            if (v === BROKEN) return;
            setExternal(false);
            write(v);
          }}
          label={t('prototype.linkTo')}
        />
        {raw && (
          <button className="ib" onClick={clear} title={t('prototype.clear')} aria-label={t('prototype.clear')}>
            <NoneI />
          </button>
        )}
      </Row>
      {external && (
        <Row label={t('prototype.url')}>
          <Field value={url} onCommit={commitUrl} label={t('prototype.urlLabel')} placeholder="https://" numeric={false} />
        </Row>
      )}
      {link?.kind === 'invalid' && <div className="notice">{t('prototype.broken', { target: raw })}</div>}
      <p className="hint" style={{ margin: 0 }}>
        {t('prototype.hint')}
      </p>
    </SidebarSection>
  );
}
