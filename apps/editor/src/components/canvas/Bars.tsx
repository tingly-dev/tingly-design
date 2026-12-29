import type React from 'react';
import { Fragment, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bindWindowDrag } from '../windowDrag';
import { BOARD_GROUPS, BOARD_SIZES, type Size } from '@dc/core';
import { addBoardOfSize, addPage, deletePage, movePage, renamePage, shiftPage } from '../../actions';
import { useCanvas, useStore, type Tool } from '../../store';
import { editCanvas } from '../../editEngine';
import { readSizes } from '../motion/motionSizes';
import { fitAll, zoomAt, zoomToSelection, setView, onPage } from './view';
import { Menu, MenuDivider, MenuHeading, MenuItem } from '../Menu';
import {
  ArrowI,
  Caret,
  Cursor,
  Frame,
  SectionI,
  Hand,
  LineI,
  Note,
  Oval,
  Pen,
  Play,
  Rect,
  ScaleI,
  Shapes,
  TextT,
} from '../icons';
import { InlineRename } from '../InlineRename';
import { FileMenu } from '../FileMenu';
import { useThemeSlot } from '../panel/theme/ThemeTab';
import { canvasExportItems } from './Board';
import { useDirectPdf } from '../../pdfExport';
import { canvasImport } from './canvasImport';
import { KindTopBar, BarButton } from '../TopBar';

const SHAPES: { tool: 'rect' | 'oval' | 'arrow' | 'line'; keys: string; icon: React.ReactElement }[] = [
  { tool: 'rect', keys: 'R', icon: <Rect /> },
  { tool: 'oval', keys: 'O', icon: <Oval /> },
  { tool: 'arrow', keys: '⇧L', icon: <ArrowI /> },
  { tool: 'line', keys: 'L', icon: <LineI /> },
];

function ToolButton({ tool, label, keys, children }: { tool: Tool; label: string; keys: string; children: React.ReactElement }) {
  const { t } = useTranslation();
  const current = useStore((s) => s.tool);
  return (
    <button
      className="tb"
      aria-pressed={current === tool}
      aria-label={label}
      title={t('app.tool.withKeys', { label, keys })}
      onClick={() => useStore.setState({ tool: current === tool && tool !== 'select' ? 'select' : tool, mode: 'edit' })}
    >
      {children}
    </button>
  );
}

function BoardSizeItem({ size, label, onDone }: { size: Size; label?: string; onDone: () => void }) {
  return (
    <MenuItem
      label={label ? `${label} ${size[0]} × ${size[1]}` : `${size[0]} × ${size[1]}`}
      onSelect={() => {
        addBoardOfSize(size);
        onDone();
      }}
    />
  );
}

function PagesMenu({ onClose, x, y }: { onClose: () => void; x: number; y: number }) {
  const { t } = useTranslation();
  const canvas = useCanvas();
  const page = useStore((s) => s.page);
  const current = page || canvas.pages[0]?.id || '';
  const [renaming, setRenaming] = useState<string | null>(null);
  const pages = canvas.pages.length ? canvas.pages : [{ id: '', name: t('app.page.name', { n: 1 }) }];
  const pageName = pages.find((p) => p.id === current)?.name ?? t('app.page.name', { n: 1 });
  // deleting drops this page's artboards (and their files) and notes; an empty built-in page has nothing to drop
  const deletable = canvas.pages.some((p) => p.id === current) || canvas.order.some((f) => canvas.boards[f] && onPage(canvas, canvas.boards[f].page, current)) || Object.values(canvas.notes).some((n) => onPage(canvas, n.page, current));
  // dragging a page row: a line before/after the page under the pointer, or at the end of the list
  const [drop, setDrop] = useState<{ id: string; where: 'before' | 'after' } | 'end' | null>(null);
  const justDragged = useRef(false);
  const reorderable = canvas.pages.length > 1;
  /** The page a drop lands before (`null` = the end), or undefined when there is no usable target. */
  const beforeFor = (target: { id: string; where: 'before' | 'after' } | 'end' | null, dragged: string): string | null | undefined => {
    if (!target) return undefined;
    if (target === 'end') return null;
    const ids = pages.map((p) => p.id);
    const at = ids.indexOf(target.id);
    if (at < 0 || target.id === dragged) return undefined;
    return target.where === 'before' ? target.id : (ids[at + 1] ?? null);
  };
  const startDrag = (e: React.PointerEvent, id: string) => {
    if (!reorderable || e.button !== 0 || id === '') return;
    const startY = e.clientY;
    const startX = e.clientX;
    let active = false;
    let target: { id: string; where: 'before' | 'after' } | 'end' | null = null;
    const move = (ev: PointerEvent) => {
      if (!active && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
      active = true;
      const under = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const row = under?.closest<HTMLElement>('[data-page-id]');
      const end = under?.closest('.pmenu-end');
      if (row?.dataset.pageId && row.dataset.pageId !== id) {
        const r = row.getBoundingClientRect();
        target = { id: row.dataset.pageId, where: ev.clientY < r.top + r.height / 2 ? 'before' : 'after' };
      } else if (end) target = 'end';
      else target = null;
      setDrop(target);
    };
    const up = () => {
      detach();
      if (!active) return;
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false), 0);
      const before = beforeFor(target, id);
      setDrop(null);
      if (before !== undefined) movePage(id, before);
    };
    const detach = bindWindowDrag({ move, up, cancel: up });
  };
  return (
    <Menu x={x} y={y} onClose={onClose} label={t('app.pages.label')}>
      <MenuHeading>{canvas.title}</MenuHeading>
      {pages.map((p) =>
        renaming === p.id ? (
          <div key={p.id} style={{ padding: '2px 4px' }}>
            <InlineRename value={p.name} label={t('app.pages.nameLabel')} onCommit={(v) => renamePage(p.id, v)} onDone={() => setRenaming(null)} />
          </div>
        ) : (
          <div
            key={p.id}
            className={`prow${drop !== null && drop !== 'end' && drop.id === p.id ? ` drop-${drop.where}` : ''}`}
            data-page-id={p.id}
            onPointerDown={(e) => startDrag(e, p.id)}
            onKeyDown={(e) => {
              if (!e.altKey) return;
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopPropagation();
                shiftPage(p.id, e.key === 'ArrowUp' ? -1 : 1);
              } else if (e.key === 'Home' || e.key === 'End') {
                e.preventDefault();
                e.stopPropagation();
                if (e.key === 'Home') {
                  if (pages[0]?.id !== p.id) movePage(p.id, pages[0]?.id ?? null);
                } else movePage(p.id, null);
              }
            }}
          >
            <MenuItem
              label={p.name}
              checked={p.id === current}
              onSelect={() => {
                if (justDragged.current) return;
                if (p.id === current && p.id) setRenaming(p.id);
                else {
                  useStore.setState({ page: p.id, selection: null });
                  onClose();
                  setTimeout(fitAll, 30);
                }
              }}
            />
          </div>
        ),
      )}
      <div className={`pmenu-end${drop === 'end' ? ' drop-end' : ''}`} aria-hidden="true" />
      <MenuDivider />
      <MenuItem
        label={t('app.pages.add')}
        onSelect={() => {
          addPage();
          onClose();
        }}
      />
      {reorderable && (
        <>
          <MenuItem label={t('common.item.moveUp')} keys="⌥↑" disabled={canvas.pages[0]?.id === current} onSelect={() => shiftPage(current, -1)} />
          <MenuItem label={t('common.item.moveDown')} keys="⌥↓" disabled={canvas.pages.at(-1)?.id === current} onSelect={() => shiftPage(current, 1)} />
          <MenuItem label={t('common.item.moveToEnd')} disabled={canvas.pages.at(-1)?.id === current} onSelect={() => movePage(current, null)} />
        </>
      )}
      {deletable && (
        <MenuItem
          label={t('app.pages.remove', { name: pageName })}
          danger
          onSelect={() => {
            onClose();
            void deletePage(current);
          }}
        />
      )}
    </Menu>
  );
}

/** The canvas's top bar: its name, the save state, and Import / Export; the tools float over the canvas. */
export function CanvasTopBar() {
  const { t } = useTranslation();
  const canvas = useCanvas();
  const mode = useStore((s) => s.mode);
  const direct = useDirectPdf();
  const theme = useThemeSlot();
  return (
    <KindTopBar
      title={{ value: canvas.title, label: t('panel.canvas.nameLabel'), hint: t('common.topbar.rename'), onRename: (v) => editCanvas((c) => (c.title = v), `title → ${v}`) }}
      theme={theme}
      file={<FileMenu claudeDesign target={canvasImport} label={t('app.importTarget')} items={() => canvasExportItems(direct)} />}
    >
      <BarButton
        icon={<Play />}
        label={mode === 'play' ? t('app.view.exitPlay') : t('app.view.play')}
        title={t('app.view.playHint')}
        on={mode === 'play'}
        onClick={() => {
          if (mode === 'play' && document.fullscreenElement) document.exitFullscreen().catch(() => {});
          useStore.setState({ mode: mode === 'play' ? 'edit' : 'play', tool: 'select', menu: null });
        }}
      />
    </KindTopBar>
  );
}

export function LeftBar() {
  const { t } = useTranslation();
  const canvas = useCanvas();
  const page = useStore((s) => s.page);
  const tool = useStore((s) => s.tool);
  const [menu, setMenu] = useState<null | 'pages' | 'shapes' | 'frame'>(null);
  const pagesBtn = useRef<HTMLButtonElement>(null);
  const shapesBtn = useRef<HTMLButtonElement>(null);
  const frameBtn = useRef<HTMLButtonElement>(null);
  const selected = useStore((s) => (s.selection?.kind === 'board' || s.selection?.kind === 'el' ? canvas.boards[s.selection.file] : undefined));
  const pageName = canvas.pages.find((p) => p.id === (page || canvas.pages[0]?.id))?.name ?? t('app.page.name', { n: 1 });
  const shape = SHAPES.find((s) => s.tool === tool);
  const at = (b: HTMLButtonElement | null) => {
    const r = b?.getBoundingClientRect();
    return { x: r?.left ?? 0, y: (r?.bottom ?? 0) + 8 };
  };
  // the sizes at the top of the menu, each once: the selected board's, then the person's own; the named presets follow, grouped as everywhere else
  const sizes: { size: Size; label?: string }[] = [];
  const offer = (size: Size, label?: string) => sizes.some((o) => o.size[0] === size[0] && o.size[1] === size[1]) || sizes.push({ size, label });
  if (selected) offer([selected.w, selected.h], t('app.tool.frameSame', { title: selected.title || t('app.tool.frame') }));
  if (menu === 'frame') for (const m of readSizes().mine) offer(m);
  return (
    <div className="bar left" role="toolbar" aria-label={t('app.tool.bar')}>
      <button ref={pagesBtn} className="tb text" aria-haspopup="menu" aria-label={t('app.pages.button', { name: pageName })} onClick={() => setMenu('pages')}>
        {pageName}
        <span className="caret">
          <Caret />
        </span>
      </button>
      <span className="sep" />
      <ToolButton tool="select" label={t('app.tool.select')} keys="V">
        <Cursor />
      </ToolButton>
      <ToolButton tool="scale" label={t('app.tool.scale')} keys="K">
        <ScaleI />
      </ToolButton>
      <ToolButton tool="hand" label={t('app.tool.hand')} keys="H">
        <Hand />
      </ToolButton>
      <ToolButton tool="text" label={t('app.tool.text')} keys="T">
        <TextT />
      </ToolButton>
      <button
        ref={frameBtn}
        className="tb"
        aria-pressed={tool === 'frame' || tool === 'section'}
        aria-haspopup="menu"
        aria-label={t('app.tool.frame')}
        title={t('app.tool.withKeys', { label: t('app.tool.frame'), keys: 'A' })}
        onClick={() => (tool === 'frame' || tool === 'section' ? useStore.setState({ tool: 'select' }) : setMenu('frame'))}
      >
        <Frame />
        <span className="caret">
          <Caret />
        </span>
      </button>
      <ToolButton tool="note" label={t('app.tool.note')} keys="N">
        <Note />
      </ToolButton>
      <ToolButton tool="draw" label={t('app.tool.draw')} keys="P">
        <Pen />
      </ToolButton>
      <button
        ref={shapesBtn}
        className="tb"
        aria-pressed={!!shape}
        aria-haspopup="menu"
        aria-label={t('app.tool.shapes')}
        title={t('app.tool.shapes')}
        onClick={() => setMenu('shapes')}
      >
        {shape?.icon ?? <Shapes />}
        <span className="caret">
          <Caret />
        </span>
      </button>
      {menu === 'pages' && <PagesMenu {...at(pagesBtn.current)} onClose={() => setMenu(null)} />}
      {menu === 'frame' && (
        <Menu {...at(frameBtn.current)} onClose={() => setMenu(null)} label={t('app.tool.frame')}>
          <MenuItem
            label={t('app.tool.frameDraw')}
            keys="A"
            icon={<Frame />}
            onSelect={() => {
              useStore.setState({ tool: 'frame', mode: 'edit' });
              setMenu(null);
            }}
          />
          <MenuItem
            label={t('app.tool.sectionDraw')}
            keys="⇧S"
            icon={<SectionI />}
            onSelect={() => {
              useStore.setState({ tool: 'section', mode: 'edit' });
              setMenu(null);
            }}
          />
          <MenuDivider />
          <div className="menu-scroll">
            {sizes.map((o) => (
              <BoardSizeItem key={o.size.join('x')} size={o.size} label={o.label} onDone={() => setMenu(null)} />
            ))}
            {BOARD_GROUPS.map((g) => (
              <Fragment key={g}>
                <MenuHeading>{t(`canvas.boardGroup.${g}`)}</MenuHeading>
                {BOARD_SIZES.filter((b) => b.group === g).map((b) => (
                  <BoardSizeItem key={b.id} size={b.size} label={t(`canvas.boardSize.${b.id}`)} onDone={() => setMenu(null)} />
                ))}
              </Fragment>
            ))}
          </div>
        </Menu>
      )}
      {menu === 'shapes' && (
        <Menu {...at(shapesBtn.current)} onClose={() => setMenu(null)} label={t('app.tool.shapes')}>
          {SHAPES.map((s) => (
            <MenuItem
              key={s.tool}
              label={t(`app.shape.${s.tool}`)}
              keys={s.keys}
              icon={s.icon}
              onSelect={() => {
                useStore.setState({ tool: s.tool, mode: 'edit' });
                setMenu(null);
              }}
            />
          ))}
        </Menu>
      )}
    </div>
  );
}

export function RightBar() {
  const { t } = useTranslation();
  const zoom = useStore((s) => s.view.zoom);
  const viewport = useStore((s) => s.viewport);
  const [zoomMenu, setZoomMenu] = useState(false);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const zoomBtn = useRef<HTMLButtonElement>(null);
  const setZoom = (z: number) => {
    const s = useStore.getState();
    const k = z / s.view.zoom;
    const cx = s.viewport.w / 2;
    const cy = s.viewport.h / 2;
    setView({ zoom: z, x: cx - (cx - s.view.x) * k, y: cy - (cy - s.view.y) * k });
  };
  return (
    <div className="bar right" role="toolbar" aria-label={t('app.view.bar')}>
      <button
        ref={zoomBtn}
        className="tb text"
        aria-haspopup="menu"
        aria-label={t('app.view.zoomButton', { zoom: Math.round(zoom * 100) })}
        onClick={() => {
          // measured on open, not on every render: a zoom gesture re-renders this bar each wheel event
          const b = zoomBtn.current?.getBoundingClientRect();
          setMenuAt(b ? { x: b.right, y: b.bottom + 8 } : null);
          setZoomMenu(true);
        }}
      >
        <span className="zoomval">{Math.round(zoom * 100)}%</span>
        <span className="caret">
          <Caret />
        </span>
      </button>
      {zoomMenu && (
        <Menu x={(menuAt?.x ?? 0)} y={(menuAt?.y ?? 0)} align="right" onClose={() => setZoomMenu(false)} label={t('app.view.zoom')}>
          <MenuItem label={t('app.view.zoomIn')} keys="⌘+" onSelect={() => zoomAt(1.25, viewport.w / 2, viewport.h / 2)} />
          <MenuItem label={t('app.view.zoomOut')} keys="⌘−" onSelect={() => zoomAt(0.8, viewport.w / 2, viewport.h / 2)} />
          <MenuDivider />
          <MenuItem label={t('app.view.fitAll')} keys="⇧1" onSelect={() => (fitAll(), setZoomMenu(false))} />
          <MenuItem label={t('app.view.zoomToSelection')} keys="⇧2" onSelect={() => (zoomToSelection(), setZoomMenu(false))} />
          <MenuDivider />
          {[0.5, 1, 2].map((z) => (
            <MenuItem key={z} label={`${z * 100}%`} keys={z === 1 ? '⌘0' : undefined} onSelect={() => (setZoom(z), setZoomMenu(false))} />
          ))}
        </Menu>
      )}
    </div>
  );
}
