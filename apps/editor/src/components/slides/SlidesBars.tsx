import { canCallApi } from '../../api';
import { useRef, useState } from 'react';
import { IconTable } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { ICON_NAMES } from '@dc/core';
import { useDeck } from '../../store';
import { editDeck } from '../../editEngine';
import { INSERTS, insertOnSlide, uploadImage, slidesImport } from './slides';
import { Menu, MenuDivider, MenuItem } from '../Menu';
import { KindTopBar, BarButton } from '../TopBar';
import { Caret, Picture, Presentation, Shapes, TextT } from '../icons';
import { slidesExportItems } from './exportDeck';
import { FileMenu } from '../FileMenu';
import { useThemeSlot } from '../panel/theme/ThemeTab';
import { useDirectPdf } from '../../pdfExport';
import { startPresent, startPresenter } from './presentState';
import { PptxExportDialog } from './PptxExportDialog';
import { ConvertToMotionDialog } from './ConvertToMotion';

const SHAPES = ['rect', 'rounded', 'ellipse', 'diamond', 'arrow-right', 'arrow-left', 'arrow-up', 'arrow-down', 'line'] as const;

export function TopLeft() {
  const [menu, setMenu] = useState<null | 'shapes' | 'icons'>(null);
  const shapesBtn = useRef<HTMLButtonElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const { t } = useTranslation();
  const theme = useThemeSlot();
  const at = (b: HTMLElement | null) => {
    const r = b?.getBoundingClientRect();
    return { x: r?.left ?? 0, y: (r?.bottom ?? 0) + 8 };
  };
  return (
    <div className="bar left" role="toolbar" aria-label={t('slides.toolbar.insert')}>
      <button className="tb" aria-label={t('slides.toolbar.insertText')} title={t('slides.toolbar.insertText')} onClick={() => insertOnSlide(INSERTS.text, true)}>
        <TextT />
      </button>
      <button className="tb" aria-label={t('slides.toolbar.insertImage')} title={t('slides.toolbar.insertImage')} onClick={() => file.current?.click()}>
        <Picture />
      </button>
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        hidden
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) void uploadImage(f);
        }}
      />
      <button className="tb" aria-label={t('slides.toolbar.insertTable')} title={t('slides.toolbar.insertTable')} onClick={() => insertOnSlide(INSERTS.table, false)}>
        <IconTable size={16} stroke={1.6} aria-hidden="true" />
      </button>
      <button ref={shapesBtn} className="tb" aria-haspopup="menu" aria-label={t('slides.toolbar.shapesMenu')} title={t('slides.toolbar.shapesMenu')} onClick={() => setMenu('shapes')}>
        <Shapes />
        <span className="caret">
          <Caret />
        </span>
      </button>
      {menu === 'shapes' && (
        <Menu {...at(shapesBtn.current)} onClose={() => setMenu(null)} label={t('slides.toolbar.shapes')}>
          {SHAPES.map((k) => (
            <MenuItem key={k} label={t(`slides.shape.${k}`)} onSelect={() => (setMenu(null), insertOnSlide(INSERTS.shape(k), true))} />
          ))}
          <MenuDivider />
          <MenuItem label={t('slides.toolbar.connector')} onSelect={() => (setMenu(null), insertOnSlide(INSERTS.connector, true))} />
          <MenuItem label={t('slides.toolbar.icon')} onSelect={() => setMenu('icons')} />
        </Menu>
      )}
      {menu === 'icons' && (
        <Menu {...at(shapesBtn.current)} onClose={() => setMenu(null)} label={t('slides.toolbar.icons')}>
          <div className="iconpick">
            {ICON_NAMES.map((n) => (
              <button key={n} className="tb" title={n} onClick={() => (setMenu(null), insertOnSlide(INSERTS.icon(n), true))}>
                {n}
              </button>
            ))}
          </div>
        </Menu>
      )}
    </div>
  );
}

/** The deck's top bar: its name, the save state, and Import / Export; the tools float over the stage. */
export function SlidesTopBar() {
  const deck = useDeck();
  const direct = useDirectPdf();
  const [menu, setMenu] = useState<null | 'play'>(null);
  const [converting, setConverting] = useState(false);
  const playBtn = useRef<HTMLButtonElement>(null);
  const theme = useThemeSlot();
  const { t } = useTranslation();
  const at = (b: HTMLElement | null) => {
    const r = b?.getBoundingClientRect();
    return { x: r?.right ?? 0, y: (r?.bottom ?? 0) + 8, align: 'right' as const };
  };
  const bar = (
    <KindTopBar
      title={{
        value: deck.title,
        label: t('slides.toolbar.deckName'),
        hint: t('slides.toolbar.renameHint'),
        onRename: (v) => editDeck((d) => (d.title = v), t('slides.journal.title', { title: v })),
      }}
      theme={theme}
      file={<FileMenu claudeDesign target={slidesImport} label={t('slides.toolbar.importLabel')} items={() => slidesExportItems(direct, canCallApi('convertMotion') ? () => setConverting(true) : undefined)} />}
    >
      <BarButton btnRef={playBtn} icon={<Presentation />} label={t('slides.toolbar.present')} menu on={menu === 'play'} onClick={() => setMenu('play')} />
      <PptxExportDialog />
      {menu === 'play' && (
        <Menu {...at(playBtn.current)} onClose={() => setMenu(null)} label={t('slides.toolbar.present')}>
          <MenuItem label={t('slides.toolbar.presentFromStart')} onSelect={() => (setMenu(null), startPresent(0))} />
          <MenuItem label={t('common.shortcut.presentHere')} onSelect={() => (setMenu(null), startPresent(null))} />
          <MenuItem label={t('slides.toolbar.presentWithNotes')} onSelect={() => (setMenu(null), startPresent(null, true))} />
          <MenuDivider />
          <MenuItem label={t('slides.toolbar.presentPresenter')} onSelect={() => (setMenu(null), startPresenter(null))} />
        </Menu>
      )}
    </KindTopBar>
  );
  // the dialog is drawn on the body, so it goes beside the bar rather than inside it
  return (
    <>
      {bar}
      {converting && <ConvertToMotionDialog onClose={() => setConverting(false)} />}
    </>
  );
}
