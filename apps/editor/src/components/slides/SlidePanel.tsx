import { useMemo, useState } from 'react';
import { IconCopy, IconPencil, IconRefresh, IconStar, IconStarFilled, IconTrash } from '@tabler/icons-react';
import { ShortcutLine } from '../Shortcuts';
import { useTranslation } from 'react-i18next';
import { BUILDS, deckSize, TRANSITIONS, attr, checkSlide, getStyle, googleFace, isLayoutFile, layerTree, layoutIdOf, rootElement, slideFile, slideIdOf, slideLayout, type Layer, isHtmlDeck } from '@dc/core';
import { deckOf, display, parsed, useDeck, useStore } from '../../store';
import { editDeck, editElement } from '../../editEngine';
import { isHidden, resizeDeck, setSectionAttr, slideTitle, toggleHidden } from './slides';
import { deleteLayout, duplicateLayout, layoutName, layoutUsage, openLayout, renameLayout, resetSlideToLayout, setDefaultLayout, updateSlidesUsingLayout } from './layouts';
import { SaveLayoutDialog } from './LayoutPicker';
import { InlineRename } from '../InlineRename';
import { IssueList } from '../IssueList';
import { ColorField, Field, Row, Select } from '../panel/fields';
import { Chevron, RoleIcon } from '../icons';
import { DsInstall } from '../panel/theme/DsInstall';
import { SizeRows } from '../panel/SizeRows';
import { SidebarSection, SidebarSubheading } from '../../ui/sidebar';

const ROLES = ['Slide', 'Column', 'Row', 'Grid', 'Text', 'Image', 'Vector', 'Link', 'Group', 'Embed', 'Artboard', 'Shape', 'Icon', 'Connector', 'Table', 'Notes'] as const;
type KnownRole = (typeof ROLES)[number];
const isKnownRole = (r: string): r is KnownRole => (ROLES as readonly string[]).includes(r);

/** A whole slide (or the layout being edited) selected: its id, look, and — on a slide — its transition, skipping and layout. */
export function SlideProps({ file }: { file: string }) {
  const isLayout = isLayoutFile(file);
  const id = slideIdOf(file) ?? layoutIdOf(file) ?? file.replace(/^slides\/|\.html$/g, '');
  const source = useStore((s) => display(s, file));
  const doc = source ? parsed(source) : null;
  const root = doc ? rootElement(doc) : undefined;
  const deck = useDeck();
  const html = isHtmlDeck(deck);
  const issues = useMemo(() => (doc ? checkSlide(doc, id, { html }) : []), [doc, id, html]);
  const layoutId = source ? slideLayout(source) : null;
  const used = useStore((s) => (s.layout ? layoutUsage(s)[s.layout] ?? 0 : 0));
  const { t } = useTranslation();
  if (!root) return <div className="empty">{t('slides.slideProps.empty')}</div>;
  const style = attr(root, 'style') ?? '';
  const set = (prop: string, value: string | null) => editElement(file, [{ kind: 'style', tid: root.tid, prop, value }]);
  return (
    <SidebarSection dense className="sec" title={isLayout ? t('slides.layout.heading') : t('slides.slideProps.heading')}>
      <Row label={t('slides.slideProps.title')}>
        <span className="hint" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {slideTitle(source, id)}
        </span>
      </Row>
      <Row label={t('slides.slideProps.id')}>
        <code className="hint">{id}</code>
      </Row>
      {isLayout ? (
        <Row label={t('slides.layout.pages')}>
          <span className="hint">{t('slides.layout.usedBy', { count: used })}</span>
        </Row>
      ) : (
        <>
          {layoutId && (
            <Row label={t('slides.layout.layout')}>
              <span className="hint" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {layoutName(deck, layoutId)}
              </span>
              <button className="btn sm outline" onClick={() => layoutId && resetSlideToLayout(id)}>
                {t('slides.layout.reset')}
              </button>
            </Row>
          )}
          <Row label={t('slides.slideProps.transition')}>
            <Select
              value={attr(root, 'data-transition') ?? ''}
              options={[{ value: '', label: t('slides.transition.none') }, ...TRANSITIONS.map((x) => ({ value: x, label: t(`slides.transition.${x}`) }))]}
              onChange={(v) => setSectionAttr(id, 'data-transition', v || null)}
              label={t('slides.slideProps.transitionLabel')}
            />
          </Row>
          <Row label={t('slides.toolbar.present')}>
            <label className="chk">
              <input type="checkbox" checked={isHidden(id)} onChange={() => toggleHidden(id)} /> {t('slides.slideProps.skip')}
            </label>
          </Row>
        </>
      )}
      <Row label={t('slides.slideProps.background')}>
        <ColorField value={getStyle(style, 'background') ?? ''} onCommit={(v) => set('background', v || null)} label={t('slides.slideProps.background')} allowNone={false} />
      </Row>
      <Row label={t('slides.slideProps.textColor')}>
        <ColorField value={getStyle(style, 'color') ?? ''} onCommit={(v) => set('color', v || null)} label={t('slides.slideProps.textColor')} />
      </Row>
      <Row label={t('slides.slideProps.padding')}>
        <Field value={getStyle(style, 'padding') ?? ''} placeholder="128px" onCommit={(v) => set('padding', v.trim() || null)} label={t('slides.slideProps.padding')} numeric={false} />
      </Row>
      <SidebarSubheading>{t('slides.slideProps.check')}</SidebarSubheading>
      <IssueList issues={issues} file={file} valid={t('slides.slideProps.valid')} />
    </SidebarSection>
  );
}

/** Builds on a pinned element (present mode only). */
export function BuildRow({ file, tid }: { file: string; tid: number }) {
  const source = useStore((s) => display(s, file));
  const html = useStore((s) => isHtmlDeck(deckOf(s)));
  const { t } = useTranslation();
  const el = source ? parsed(source).elements[tid] : undefined;
  if (el && html) return <FragmentRow file={file} tid={tid} cls={attr(el, 'class') ?? ''} section={!el.parent} />;
  if (!el || !/position\s*:\s*absolute/.test(attr(el, 'style') ?? '')) return null;
  const cur = attr(el, 'data-build-in') ?? '';
  const effect = cur.split(/\s+/)[0] ?? '';
  const auto = /\bauto\b/.test(cur);
  const write = (eff: string, a: boolean) =>
    editElement(file, [{ kind: 'attr', tid, name: 'data-build-in', value: eff ? `${eff}${a ? ' auto' : ''}` : null }]);
  return (
    <SidebarSection dense className="sec" title={t('slides.build.heading')}>
      <Row label={t('slides.build.effect')}>
        <Select
          value={effect}
          options={[{ value: '', label: t('slides.build.none') }, ...BUILDS.map((b) => ({ value: b, label: t(`slides.build.${b}`) }))]}
          onChange={(v) => write(v, auto)}
          label={t('slides.build.heading')}
        />
      </Row>
      {effect && (
        <Row label={t('slides.build.timing')}>
          <Select
            value={auto ? 'auto' : 'click'}
            options={[
              { value: 'click', label: t('slides.build.onClick') },
              { value: 'auto', label: t('slides.build.afterPrevious') },
            ]}
            onChange={(v) => write(effect, v === 'auto')}
            label={t('slides.build.timing')}
          />
        </Row>
      )}
    </SidebarSection>
  );
}

/** An HTML deck: any element but the slide itself can wait for a click, reveal.js's `class="fragment"`; how it looks before and after is deck.css's. */
function FragmentRow({ file, tid, cls, section }: { file: string; tid: number; cls: string; section: boolean }) {
  const { t } = useTranslation();
  if (section) return null;
  const words = cls.split(/\s+/).filter(Boolean);
  const on = words.includes('fragment');
  const write = (v: boolean) => {
    const next = v ? [...words, 'fragment'] : words.filter((w) => w !== 'fragment' && w !== 'visible' && w !== 'current-fragment');
    editElement(file, [{ kind: 'attr', tid, name: 'class', value: next.length ? next.join(' ') : null }]);
  };
  return (
    <SidebarSection dense className="sec" title={t('slides.build.heading')}>
      <Row label={t('slides.build.appears')}>
        <Select
          value={on ? 'click' : ''}
          options={[
            { value: '', label: t('slides.build.withSlide') },
            { value: 'click', label: t('slides.build.onItsClick') },
          ]}
          onChange={(v) => write(v === 'click')}
          label={t('slides.build.appears')}
        />
      </Row>
      {on && <p className="hint">{t('slides.build.fragmentHint')}</p>}
    </SidebarSection>
  );
}

function LayoutRow({ id, name, used, isDefault }: { id: string; name: string; used: number; isDefault: boolean }) {
  const [editing, setEditing] = useState(false);
  const { t } = useTranslation();
  return (
    <div className="layoutrow">
      {editing ? (
        <InlineRename value={name} label={t('slides.layout.nameLabel')} onCommit={(v) => renameLayout(id, v)} onDone={() => setEditing(false)} />
      ) : (
        <button className="lname" title={t('slides.layout.edit')} onClick={() => openLayout(id)}>
          {name}
        </button>
      )}
      <span className="hint">{used ? t('slides.layout.usedBy', { count: used }) : t('slides.layout.unused')}</span>
      <span className="lacts">
        <button className="ib sm" aria-label={t('slides.layout.rename')} title={t('slides.layout.rename')} onClick={() => setEditing(true)}>
          <IconPencil size={14} stroke={1.6} aria-hidden="true" />
        </button>
        <button className="ib sm" aria-label={t('slides.layout.update')} title={t('slides.layout.update', { count: used })} disabled={!used} onClick={() => updateSlidesUsingLayout(id)}>
          <IconRefresh size={14} stroke={1.6} aria-hidden="true" />
        </button>
        <button className="ib sm" aria-label={t('slides.layout.duplicate')} title={t('slides.layout.duplicate')} onClick={() => duplicateLayout(id)}>
          <IconCopy size={14} stroke={1.6} aria-hidden="true" />
        </button>
        <button
          className={`ib sm${isDefault ? ' on' : ''}`}
          aria-label={t('slides.layout.setDefault')}
          aria-pressed={isDefault}
          title={isDefault ? t('slides.layout.isDefault') : t('slides.layout.setDefault')}
          onClick={() => setDefaultLayout(isDefault ? null : id)}
        >
          {isDefault ? <IconStarFilled size={14} aria-hidden="true" /> : <IconStar size={14} stroke={1.6} aria-hidden="true" />}
        </button>
        <button className="ib sm danger" aria-label={t('slides.layout.delete')} title={t('slides.layout.delete')} onClick={() => void deleteLayout(id)}>
          <IconTrash size={14} stroke={1.6} aria-hidden="true" />
        </button>
      </span>
    </div>
  );
}

/** The deck's saved layouts: open one to change it, or manage it. */
export function LayoutsSection() {
  // the whole snapshot: a freshly built usage object on every render trips zustand's cached-snapshot rule
  const state = useStore();
  const deck = deckOf(state);
  const usage = layoutUsage(state);
  const slide = state.slide;
  const source = slide ? display(state, slideFile(slide)) : undefined;
  const [saving, setSaving] = useState(false);
  const { t } = useTranslation();
  const layouts = Object.entries(deck.layouts ?? {});
  return (
    <SidebarSection dense className="sec layouts" title={t('slides.layout.heading')}>
      {layouts.length ? (
        layouts.map(([id, x]) => <LayoutRow key={id} id={id} name={x.name} used={usage[id] ?? 0} isDefault={deck.defaultLayout === id} />)
      ) : (
        <p className="hint" style={{ margin: 0 }}>
          {t('slides.layout.none')}
        </p>
      )}
      <p className="hint" style={{ margin: 0 }}>
        {t('slides.layout.hint')}
      </p>
      {slide && source !== undefined && (
        <button className="btn sm outline" onClick={() => setSaving(true)}>
          {t('slides.layout.saveCurrent')}
        </button>
      )}
      {saving && slide && <SaveLayoutDialog slideId={slide} defaultName={slideTitle(source, slide)} close={() => setSaving(false)} />}    </SidebarSection>
  );
}

/** Nothing selected: the deck itself — its name and typefaces. */
export function DeckProps() {
  const deck = useDeck();
  const [font, setFont] = useState('');
  const { t } = useTranslation();
  const faces = Object.entries(deck.faces);
  return (
    <SidebarSection dense className="sec">
      <div className="empty" style={{ textAlign: 'center', padding: '8px 0 4px' }}>
        <div style={{ color: 'var(--ink)', fontWeight: 500 }}>{t('slides.deckProps.nothingSelected')}</div>
        {t('slides.deckProps.hint')}
      </div>
      <SidebarSubheading>{t('slides.deckProps.heading')}</SidebarSubheading>
      <Row label={t('slides.deckProps.name')}>
        <Field
          value={deck.title}
          numeric={false}
          label={t('slides.toolbar.deckName')}
          onCommit={(v) => v.trim() && editDeck((d) => (d.title = v.trim()), t('slides.journal.title', { title: v.trim() }))}
        />
      </Row>
      <SizeRows
        size={deckSize(deck)}
        onResize={resizeDeck}
      />
      <LayoutsSection />
      <SidebarSubheading>{t('slides.deckProps.fonts')}</SidebarSubheading>
      {faces.length ? (
        faces.map(([k, f]) => (
          <div key={k} className="face">
            <span className="fname" style={{ fontFamily: `'${f.family}', sans-serif` }}>
              {f.family}
            </span>
            <button className="btn outline" onClick={() => editDeck((d) => void delete d.faces[k], t('slides.journal.typefaceRemoved', { family: f.family }))}>
              {t('common.remove')}
            </button>
          </div>
        ))
      ) : (
        <p className="hint" style={{ margin: 0 }}>
          {t('slides.deckProps.noFonts')}
        </p>
      )}
      <form
        className="faceadd"
        onSubmit={(e) => {
          e.preventDefault();
          const f = font.trim();
          if (!f) return;
          if (Object.keys(deck.faces).length >= 4) return;
          const [key, face] = googleFace(f);
          editDeck((d) => (d.faces[key] = face), t('slides.journal.typefaceAdded', { family: f }));
          setFont('');
        }}
      >
        <input
          className="input"
          placeholder={t('slides.deckProps.fontPlaceholder')}
          value={font}
          onChange={(e) => setFont(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
          aria-label={t('slides.deckProps.addFont')}
        />
        <button className="btn outline" type="submit" disabled={faces.length >= 4}>
          {t('common.add')}
        </button>
      </form>
      <p className="hint" style={{ margin: 0 }}>
        {t('slides.deckProps.fontsHint')}
      </p>
      <DsInstall />
      <SidebarSubheading>{t('slides.deckProps.shortcuts')}</SidebarSubheading>
      <ShortcutLine kind="slides" />
    </SidebarSection>
  );
}
