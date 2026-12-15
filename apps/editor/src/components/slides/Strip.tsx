import { SideResizer } from '../SideResizer';
import { InlineRename } from '../InlineRename';
import { SidebarSection } from '../../ui/sidebar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { deckSize, checkSlide, sectionsOf, slideFile, slideLayout, isHtmlDeck } from '@dc/core';
import { deckOf, display, parsed, useDeck, useSlideIds, useStore } from '../../store';
import { addSection, deleteSlide, duplicateSlide, goToSlide, isHidden, moveSlide, removeSection, renameSection, shiftSlide, slideTitle, toggleHidden } from './slides';
import { layoutName } from './layouts';
import { LayoutPicker, SaveLayoutDialog } from './LayoutPicker';
import { SlideFrame } from './SlideFrame';
import { ItemMenuItems } from '../ItemMenu';
import { slideLink } from '../../pageLink';
import { Menu, MenuItem } from '../Menu';
import { SendToItems } from '../SendTo';
import { copyPageById } from '../../pageClipboard';

const THUMB_W = 176;

function Thumb({
  id,
  index,
  last,
  afterId,
  onDropSlide,
  onPickNew,
  onApply,
  onSave,
}: {
  id: string;
  index: number;
  last: boolean;
  /** the slide after this one, so a drop below it can land before that slide */
  afterId: string | null;
  onDropSlide: (from: string, at: 'before' | 'after') => void;
  onPickNew: (after: string) => void;
  onApply: (slideId: string) => void;
  onSave: (slideId: string) => void;
}) {
  const width = useStore((s) => deckSize(deckOf(s))[0]);
  const height = useStore((s) => deckSize(deckOf(s))[1]);
  const current = useStore((s) => s.slide === id && !s.layout);
  const source = useStore((s) => display(s, slideFile(id)));
  const layout = useStore((s) => (source ? slideLayout(source) : null));
  const layoutLabel = useStore((s) => (layout ? layoutName(deckOf(s), layout) : ''));
  // A thumbnail is drawn the first time it comes near the strip, not all at once: a long deck would
  // otherwise create every slide's frame in one commit (`.design/performance.md`). Off screen, a
  // plain box of the slide's size stands in until it is scrolled to.
  const [live, setLive] = useState(false);
  const hidden = useMemo(() => (live && source ? isHidden(id) : false), [live, source, id]);
  const html = useStore((s) => isHtmlDeck(deckOf(s)));
  const errors = useMemo(() => (live && source ? checkSlide(parsed(source), id, { html }).filter((i) => i.level === 'error').length : 0), [live, source, id, html]);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [over, setOver] = useState<'before' | 'after' | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();
  useEffect(() => {
    if (live) return;
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') return setLive(true);
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      setLive(true);
      io.disconnect();
    }, { root: el.closest('.slist'), rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [live]);
  useEffect(() => {
    if (current) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [current]);
  return (
    <div
      ref={ref}
      className={`thumb ${current ? 'on' : ''} ${hidden ? 'skipped' : ''} ${over ? `over ${over}` : ''}`}
      role="option"
      aria-selected={current}
      aria-label={t('slides.strip.thumb', { n: index + 1, title: slideTitle(source, id) })}
      data-slide={id}
      draggable
      onClick={() => goToSlide(id)}
      onContextMenu={(e) => {
        e.preventDefault();
        goToSlide(id);
        setMenu({ x: e.clientX, y: e.clientY });
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/x-slide', id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('text/x-slide')) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        setOver(e.clientY < r.top + r.height / 2 ? 'before' : 'after');
      }}
      onDragLeave={() => setOver(null)}
      onDrop={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const at = e.clientY < r.top + r.height / 2 ? 'before' : 'after';
        setOver(null);
        const from = e.dataTransfer.getData('text/x-slide');
        if (from && from !== id) onDropSlide(from, at);
      }}
    >
      <span className="num">{index + 1}</span>
      <div className="tframe">
        {live ? (
          <SlideFrame id={id} scale={THUMB_W / width} use="thumb" />
        ) : (
          <div className="tph" style={{ width: THUMB_W, height: Math.round((THUMB_W * height) / width) }} aria-hidden="true" />
        )}
        {hidden && <span className="tag">{t('slides.strip.skipped')}</span>}
        {errors > 0 && (
          <span className="tag err" title={t('slides.strip.errors', { count: errors })}>
            {errors}
          </span>
        )}
        {layout && <span className="tag layout" title={t('slides.layout.onLayout', { name: layoutLabel })}>{layoutLabel}</span>}
      </div>
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} label={t('slides.strip.menu.label')}>
          <ItemMenuItems
            close={() => setMenu(null)}
            onAdd={() => onPickNew(id)}
            onDuplicate={() => duplicateSlide(id)}
            duplicateLabel={t('slides.strip.menu.duplicateSlide')}
            onEarlier={index > 0 ? () => shiftSlide(id, -1) : null}
            onLater={last ? null : () => shiftSlide(id, 1)}
            extra={
              <>
                <MenuItem label={t('slides.strip.menu.applyLayout')} onSelect={() => (setMenu(null), onApply(id))} />
                <MenuItem label={t('slides.strip.menu.saveLayout')} onSelect={() => (setMenu(null), onSave(id))} />
                <MenuItem label={hidden ? t('slides.strip.menu.unskip') : t('slides.strip.menu.skip')} onSelect={() => (setMenu(null), toggleHidden(id))} />
                <MenuItem label={t('slides.strip.menu.startSection')} onSelect={() => (setMenu(null), addSection(id))} />
                <MenuItem label={t('crossKind.copyPage')} onSelect={() => (setMenu(null), copyPageById(id))} />
                <SendToItems page={id} close={() => setMenu(null)} />
              </>
            }
            onCopyLink={slideLink(id)}
            onDelete={() => void deleteSlide(id)}
          />
        </Menu>
      )}
    </div>
  );
}

function SectionHead({ k, description }: { k: string; description: string }) {
  const [editing, setEditing] = useState(false);
  const { t } = useTranslation();
  if (!k) return null;
  return (
    <SidebarSection
      className="shead"
      title={
        editing ? (
          <InlineRename value={description} label={t('slides.section.descriptionLabel')} onCommit={(v) => renameSection(k, v)} onDone={() => setEditing(false)} />
        ) : (
          <span className="d" title={t('slides.section.renameHint')} onDoubleClick={() => setEditing(true)}>
            {description || t('slides.section.unnamed')}
          </span>
        )
      }
      action={
        <button className="ib" aria-label={t('slides.section.remove')} title={t('slides.section.remove')} onClick={() => removeSection(k)}>
          ×
        </button>
      }
    />
  );
}

export function Strip() {
  const deck = useDeck();
  const ids = useSlideIds();
  const slide = useStore((s) => s.slide);
  const groups = useMemo(() => sectionsOf(deck, ids), [deck, ids]);
  const [picker, setPicker] = useState<{ mode: 'new' | 'apply'; slideId?: string; after?: string | null } | null>(null);
  const [saveFor, setSaveFor] = useState<string | null>(null);
  const { t } = useTranslation();
  const saveSource = useStore((s) => (saveFor ? display(s, slideFile(saveFor)) : undefined));
  let n = 0;
  return (
    <aside className="strip" aria-label={t('slides.strip.label')}>
      <SideResizer id="strip" edge="end" name={t('slides.strip.label')} />
      <div className="slist" role="listbox" aria-label={t('slides.strip.list')}>
        {groups.map((g, gi) => (
          <div key={g.key || gi} className="sgroup">
            <SectionHead k={g.key} description={g.description} />
            {g.ids.map((id) => {
              const index = n++;
              return (
                <Thumb
                  key={id}
                  id={id}
                  index={index}
                  last={index === ids.length - 1}
                  afterId={ids[index + 1] ?? null}
                  onDropSlide={(from, at) => moveSlide(from, at === 'before' ? id : (ids[index + 1] ?? null))}
                  onPickNew={(after) => setPicker({ mode: 'new', after })}
                  onApply={(slideId) => setPicker({ mode: 'apply', slideId })}
                  onSave={(slideId) => setSaveFor(slideId)}
                />
              );
            })}
          </div>
        ))}
        <div
          className="sdrop"
          onDragOver={(e) => e.dataTransfer.types.includes('text/x-slide') && e.preventDefault()}
          onDrop={(e) => {
            const from = e.dataTransfer.getData('text/x-slide');
            if (from) moveSlide(from, null);
          }}
        />
      </div>
      <SidebarSection>
        <button className="btn outline addslide" onClick={() => setPicker({ mode: 'new', after: slide })}>
          {t('slides.strip.addSlide')}
        </button>
      </SidebarSection>
      {picker && <LayoutPicker mode={picker.mode} slideId={picker.slideId} after={picker.after} close={() => setPicker(null)} />}
      {saveFor && saveSource !== undefined && (
        <SaveLayoutDialog slideId={saveFor} defaultName={slideTitle(saveSource, saveFor)} close={() => setSaveFor(null)} />
      )}
    </aside>
  );
}
