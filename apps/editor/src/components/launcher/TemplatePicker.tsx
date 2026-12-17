import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { translator } from '@dc/i18n';
import {
  CANVAS_FILE,
  DECK_FILE,
  DOC_INDEX,
  parseCanvas,
  parseDeck,
  parseDoc,
  projectPagePreview,
  tabFile,
  templateFiles,
  templateOf,
  templatesOf,
  type ProjectKind,
  type ProjectPreview,
  type TemplateDef,
  type TemplateKind,
} from '@dc/core';
import { chatMarkdown } from '../../chatMarkdown';
import { currentLanguage } from '../../i18n';
import { useElementSize } from '../../hooks';
import { KindIcon } from '@dc/portal/kinds';
import { Preview } from './Preview';

interface Info {
  preview?: ProjectPreview;
  /** a doc's first tab, rendered as the card's page */
  md?: string;
  count: number;
}

/** Per kind that ships templates: how many pages a template has, and what Blank says it starts with. */
const TEMPLATE_KIND: Record<TemplateKind, { count: (files: Record<string, string>) => number; blank: 'templates.blankDesign' | 'templates.blankSlides' | 'templates.blankDocs' }> = {
  design: { count: (files) => parseCanvas(files[CANVAS_FILE]).order.length, blank: 'templates.blankDesign' },
  slides: { count: (files) => parseDeck(files[DECK_FILE]).order.length, blank: 'templates.blankSlides' },
  docs: { count: (files) => parseDoc(files[DOC_INDEX]).tabs.length, blank: 'templates.blankDocs' },
};

/** A gallery of the kind's starter templates beside Blank. Selecting is `value`; arrow keys move and pick. */
export function TemplatePicker({ kind, value, onChange }: { kind: ProjectKind; value: string; onChange: (id: string) => void }) {
  const { t } = useTranslation();
  const lang = currentLanguage();
  const templates = useMemo(() => templatesOf(kind), [kind]);
  const [info, setInfo] = useState<Record<string, Info>>({});
  const grid = useRef<HTMLDivElement>(null);
  // no templates for this kind: the chooser steps aside and Blank is what the dialog already is
  useEffect(() => {
    if (!templates.length) return;
    let live = true;
    const tr = translator(lang);
    void (async () => {
      const out: Record<string, Info> = {};
      for (const def of templates) {
        try {
          const title = tr(`templates.${def.root}.sampleTitle`);
          const files = templateFiles(def.id, { title, lang, t: tr });
          if (!files) continue;
          const count = TEMPLATE_KIND[def.kind].count(files);
          const preview = await projectPagePreview(def.kind, undefined, files);
          let md: string | undefined;
          if (def.kind === 'docs') {
            const doc = parseDoc(files[DOC_INDEX]);
            const first = doc.tabs[0];
            md = first ? files[tabFile(first.id)] : undefined;
          }
          out[def.id] = { preview, md, count };
        } catch {
          out[def.id] = { count: 0 };
        }
      }
      if (live) setInfo(out);
    })();
    return () => {
      live = false;
    };
  }, [templates, lang]);
  if (!templates.length) return null;
  const ids = ['', ...templates.map((d) => d.id)];
  const at = Math.max(0, ids.indexOf(value));
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    const cards = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=radio]')];
    const i = cards.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? cards.length - 1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? Math.min(cards.length - 1, i + 1) : Math.max(0, i - 1);
    cards[j]?.focus();
    cards[j]?.click();
  };
  const blankBlurb = t(TEMPLATE_KIND[templates[0].kind].blank);
  return (
    <div className="tpl">
      <div className="tplhead">
        <span>{t('templates.heading')}</span>
      </div>
      <div ref={grid} className="tplgrid" role="radiogroup" aria-label={t('templates.heading')} onKeyDown={move}>
        <button type="button" role="radio" aria-checked={value === ''} data-template="blank" className="tplcard tplblankcard" tabIndex={at === 0 ? 0 : -1} onClick={() => onChange('')}>
          <span className="tplblankart">
            <KindIcon kind={kind} size={22} />
          </span>
          <span className="tplname">{t('templates.blank')}</span>
          <span className="tpldesc">{blankBlurb}</span>
        </button>
        {templates.map((def, i) => (
          <TemplateCard key={def.id} def={def} info={info[def.id]} selected={value === def.id} tabIndex={at === i + 1 ? 0 : -1} onSelect={() => onChange(def.id)} />
        ))}
      </div>
    </div>
  );
}

function TemplateCard({ def, info, selected, tabIndex, onSelect }: { def: TemplateDef; info?: Info; selected: boolean; tabIndex: number; onSelect: () => void }) {
  const { t } = useTranslation();
  const [art, { w }] = useElementSize<HTMLDivElement>();
  return (
    <button type="button" role="radio" aria-checked={selected} data-template={def.id} className="tplcard" tabIndex={tabIndex} onClick={onSelect}>
      <div ref={art} className="tplprev">
        {info === undefined ? (
          <div className="tpl-skel" aria-hidden="true" />
        ) : info.md !== undefined ? (
          <div className="tpl-docpage" dangerouslySetInnerHTML={{ __html: chatMarkdown(info.md) }} />
        ) : info.preview ? (
          <Preview p={info.preview} project="" width={w} />
        ) : (
          <div className="tpl-skel fail">{t('templates.previewFailed')}</div>
        )}
      </div>
      <span className="tplname">{t(`templates.${def.root}.name`)}</span>
      <span className="tpldesc">{t(`templates.${def.root}.desc`)}</span>
      <span className="tplcount">{t(`launcher.kind.${def.kind}.count`, { count: info?.count ?? 0 })}</span>
    </button>
  );
}
