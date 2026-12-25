import { canReadEntries } from '../../sdk/actions';
import { supports } from '../../sdk/runtime';
import { canCallApi } from '../../api';
import { SideResizer } from '../SideResizer';
import { ShortcutLine } from '../Shortcuts';
import type React from 'react';
import { useTranslation } from 'react-i18next';
import { attr, isLinkedPicture, layoutFile } from '@dc/core';
import { display, openPane, parsed, useCanvas, useStore } from '../../store';
import { paneIds, type PanelTab } from '../../panes';
import { ChatBody } from '../ChatPane';
import { chatTab, SideTabs } from './SideTabs';
import { FilesPane } from '../canvas/FilesPane';
import { CodeTab } from './panes/CodeTab';
import { ElementProps } from './props/ElementProps';
import { MultiProps } from './props/MultiProps';
import { PrototypeLinkRow } from './props/PrototypeLinkRow';
import { BoardEmbedProps, isBoardEmbedEl, isLinkedImgEl } from './props/BoardEmbedProps';
import { LinkedPanel } from './panes/LinkedPanel';
import { LayerTree } from './layers/LayerTree';
import { LockNotice } from './LockNotice';
import { lockOf } from '../../layerFlags';
import { stageFile } from '../../selection';
import { BoardProps, ItemProps } from './props/OtherProps';
import { Field, Row } from './fields';
import { editCanvas } from '../../editEngine';
import { BuildRow, DeckProps, SlideProps } from '../slides/SlidePanel';
import { DsInstall } from './theme/DsInstall';
import { ThemeTab } from './theme/ThemeTab';
import { ReviewPane } from './panes/ReviewPane';
import { ContentPane } from './panes/ContentPane';
import { JQueryBox } from './panes/JQueryBox';
import { TemplateValues, TweaksTab } from './props/TemplateValues';
import { EffectsPane } from '../motion/EffectsPane';
import { AnimRow, AudioProps, FormatNote, MotionLayers, MotionProps, SceneProps } from '../motion/MotionPanel';
import { SidebarSection } from '../../ui/sidebar';

/**
 * The tabs of the canvas, deck and motion column: while the built-in agent is there the
 * conversation's Agent tab first (the strip scrolls when narrow, and it must stay in sight), then
 * the inspector's own (Properties, Code, Tweaks, Theme, Files, as the kind and the backend allow). Picking an inspector tab shows the inspector on it; picking
 * Agent shows the conversation in the same column.
 */
function InspectorTabs({ chat }: { chat: boolean }) {
  const { t } = useTranslation();
  const { tab, tabs } = useInspectorTabs();
  const agent = useStore((s) => !!s.kind && paneIds(s.kind).includes('chat'));
  const all = [...(agent ? [chatTab(t)] : []), ...tabs];
  return (
    <SideTabs
      tabs={all}
      value={chat ? 'chat' : tab}
      onChange={(v) => (v === 'chat' ? openPane('chat') : useStore.setState({ pane: 'inspector', panelTab: v as PanelTab }))}
      label={t('common.pane.inspector')}
      closeLabel={chat ? t('prompt.chat.close') : undefined}
    />
  );
}

/** Which inspector tabs the open kind and backend offer, and the one showing. */
function useInspectorTabs(): { tab: PanelTab; tabs: { id: PanelTab; label: string }[] } {
  const { t } = useTranslation();
  const rawTab = useStore((s) => s.panelTab);
  const slides = useStore((s) => s.kind === 'slides');
  const motion = useStore((s) => s.kind === 'motion');
  const isCanvas = useStore((s) => s.kind === 'design');
  // the Theme tab is the canvas's and the deck's; a motion piece opened after one falls back to Properties
  const themeAvailable = (slides || isCanvas) && supports('designSystems');
  const filesAvailable = isCanvas && canReadEntries();
  const tab: PanelTab = rawTab === 'theme' && !themeAvailable ? 'props' : rawTab === 'files' && !filesAvailable ? 'props' : rawTab;
  const tabs: { id: PanelTab; label: string }[] = [
    { id: 'props', label: t('panel.tabs.props') },
    { id: 'code', label: t('panel.tabs.code') },
    ...(slides || motion ? [] : [{ id: 'tweaks' as const, label: t('panel.tabs.tweaks') }]),
    ...(themeAvailable ? [{ id: 'theme' as const, label: t('panel.tabs.theme') }] : []),
    ...(filesAvailable ? [{ id: 'files' as const, label: t('panel.tabs.files') }] : []),
    // every template value and embed value of the work in one list (.design/content-i18n.md §12)
    { id: 'content' as const, label: t('panel.tabs.content') },
    ...(motion ? [{ id: 'effects' as const, label: t('panel.tabs.effects') }] : []),
  ];
  return { tab, tabs };
}

/** Layers on top; Properties / Code / Tweaks for whatever is selected below. */
function Inspector() {
  const { t } = useTranslation();
  const compact = useStore((s) => s.compactInspector);
  const { tab } = useInspectorTabs();
  const sel = useStore((s) => s.selection);
  const canvas = useCanvas();
  const slides = useStore((s) => s.kind === 'slides');
  const layoutOpen = useStore((s) => s.layout);
  const motion = useStore((s) => s.kind === 'motion');
  const audioIndex = useStore((s) => (s.kind === 'motion' ? s.motionView?.audio ?? null : null));
  const isCanvas = useStore((s) => s.kind === 'design');
  // with nothing selected, the Code tab of a deck or a motion piece shows the slide or scene on stage
  const onStage = useStore(stageFile);
  const file = sel?.kind === 'el' || sel?.kind === 'board' ? sel.file : !sel && tab === 'code' ? onStage : null;
  const source = useStore((s) => (file ? display(s, file) : undefined));
  const inspect = useStore((s) => s.inspect);
  const locked = useStore((s) => !!lockOf(s));
  const doc = source ? parsed(source) : null;
  const el = sel?.kind === 'el' && doc ? doc.elements[sel.tid] : undefined;
  const info = el && inspect?.tid === el.tid ? inspect : null;
  // how jQuery addresses the selected element: its own id, else the handle the editor numbers
  const handle = el ? (attr(el, 'id') ? `#${attr(el, 'id')}` : `#dc${el.tid}`) : undefined;

  let body: React.ReactElement;
  const multi = useStore((s) => s.selected.length > 1 && s.selected.some((x) => x.kind === 'el'));
  // the theme is the whole work's, not the selection's: it shows whatever is selected
  if (tab === 'files' && isCanvas) {
    body = <FilesPane />;
  } else if (isCanvas && !file && tab === 'code') {
    body = <div className="empty">{t('panel.empty.selectForCode')}</div>;
  } else if (isCanvas && !file && tab === 'tweaks') {
    body = sel ? <div className="empty">{t('panel.empty.selectForTweaks')}</div> : <TemplateValues />;
  } else if (multi && tab === 'props') {
    body = <MultiProps />;
  } else if (tab === 'theme' && (slides || isCanvas)) {
    body = <ThemeTab />;
  } else if (motion) {
    if (audioIndex != null && !sel) body = <AudioProps index={audioIndex} />;
    else if (file && tab === 'code') {
      body = (
        <>
          <div className="sec">
            <span className="hint">{file}</span>
            <textarea className="code" readOnly value={source ?? ''} style={{ minHeight: 360 }} aria-label={t('panel.source.sceneLabel')} />
            <span className="hint">{t('panel.source.sceneHint')}</span>
          </div>
          <JQueryBox file={file} handle={handle} />
        </>
      );
    } else if (sel?.kind === 'board' && file) body = <SceneProps file={file} />;
    else if (sel?.kind === 'el' && file && doc && el && !el.parent) body = <SceneProps file={file} />;
    else if (sel?.kind === 'el' && file && doc && el)
      body = (
        <>
          <FormatNote file={file} el={el} />
          {isBoardEmbedEl(el) && <BoardEmbedProps key={`b${file}#${el.tid}`} file={file} el={el} />}
          {isLinkedImgEl(el) && <LinkedPanel key={`l${file}#${el.tid}`} path={attr(el, 'src') ?? ''} show={{ file, el }} />}
          <ElementProps key={`${file}#${el.tid}`} file={file} el={el} info={info} />
          <AnimRow key={`a${file}#${el.tid}`} file={file} el={el} />
        </>
      );
    else if (sel?.kind === 'el') body = <div className="empty">{t('panel.empty.goneFromScene')}</div>;
    else body = <MotionProps />;
  } else if (slides && sel?.kind === 'el' && file && doc && el && tab !== 'code') {
    body = (
      <>
          {isBoardEmbedEl(el) && <BoardEmbedProps key={`b${file}#${el.tid}`} file={file} el={el} />}
          {isLinkedImgEl(el) && <LinkedPanel key={`l${file}#${el.tid}`} path={attr(el, 'src') ?? ''} show={{ file, el }} />}
          <ElementProps key={`${file}#${el.tid}`} file={file} el={el} info={info} />
          <PrototypeLinkRow key={`p${file}#${el.tid}`} file={file} el={el} />
          <BuildRow file={file} tid={el.tid} />
      </>
    );
  } else if (slides && file && (sel?.kind === 'board' || !sel)) {
    body =
      tab === 'code' ? (
        <>
          <div className="sec">
            <span className="hint">{file}</span>
            <textarea className="code" readOnly value={source ?? ''} style={{ minHeight: 360 }} aria-label={t('panel.source.slideLabel')} />
            <span className="hint">{t('panel.source.slideHint')}</span>
          </div>
          <JQueryBox file={file} />
        </>
      ) : (
        <SlideProps file={file} />
      );
  } else if (slides && !sel) {
    body = layoutOpen ? <SlideProps file={layoutFile(layoutOpen)} /> : <DeckProps />;
  } else if (sel?.kind === 'el' && file && doc) {
    if (!el) body = <div className="empty">{t('panel.empty.goneFromDesign')}</div>;
    else if (tab === 'code')
      body = (
        <>
          <CodeTab file={file} doc={doc} el={el} info={info} />
          <JQueryBox file={file} handle={handle} />
        </>
      );
    else if (tab === 'tweaks') body = <TweaksTab file={file} doc={doc} />;
    else
      body = (
        <>
          <ElementProps key={`${file}#${el.tid}`} file={file} el={el} info={info} />
          {isCanvas && <PrototypeLinkRow key={`p${file}#${el.tid}`} file={file} el={el} />}
        </>
      );
  } else if (sel?.kind === 'board' && file && canvas.boards[file]) {
    if (tab === 'tweaks' && doc) body = <TweaksTab file={file} doc={doc} />;
    else if (tab === 'code')
      body = (
        <>
          <div className="sec">
            <span className="hint">{file}</span>
            <textarea className="code" readOnly value={source ?? ''} style={{ minHeight: 360 }} aria-label={t('panel.source.boardLabel')} />
            <span className="hint">{t('panel.source.boardHint')}</span>
          </div>
          <JQueryBox file={file} />
        </>
      );
    else body = <BoardProps file={file} entry={canvas.boards[file]} />;
  } else if (sel?.kind === 'note' && canvas.notes[sel.id]) {
    const note = canvas.notes[sel.id];
    body = (
      <>
        {note.kind === 'image' && isLinkedPicture(note.src ?? '') && <LinkedPanel key={`l${sel.id}`} path={note.src ?? ''} />}
        <ItemProps id={sel.id} note={note} />
      </>
    );
  } else {
    body = (
      <>
        <div className="sec">
          <div className="empty" style={{ textAlign: 'center', padding: '8px 0 4px' }}>
            <div style={{ color: 'var(--ink)', fontWeight: 500 }}>{t('panel.empty.nothingSelected')}</div>
            {t('panel.empty.nothingSelectedHint')}
          </div>
          <SidebarSection dense title={t('panel.canvas.title')} sx={{ gap: 1 }}>
            <Row label={t('panel.canvas.name')}>
              <Field value={canvas.title} numeric={false} onCommit={(v) => v.trim() && editCanvas((c) => (c.title = v.trim()), `title → ${v.trim()}`)} label={t('panel.canvas.nameLabel')} />
            </Row>
          </SidebarSection>
        </div>
        {isCanvas && <TemplateValues />}
        <div className="sec">
          {canCallApi('installDs') && <DsInstall />}
          <SidebarSection dense title={t('panel.canvas.shortcuts')} sx={{ gap: 1 }}>
            <ShortcutLine kind="design" />
            <p className="hint" style={{ margin: 0 }}>
              {t('panel.canvas.howTo')}
            </p>
          </SidebarSection>
        </div>
      </>
    );
  }

  return (
    <aside className="panel" data-compact={compact || undefined} aria-label={t('common.pane.inspector')}>
      {!compact && <SideResizer id="inspector" edge="start" name={t('common.pane.inspector')} />}
      <InspectorTabs chat={false} />
      {tab === 'content' || tab === 'effects' ? null : motion ? <MotionLayers /> : tab === 'theme' || tab === 'files' ? null : <LayerTree />}
      {tab === 'files' ? (
        <FilesPane />
      ) : tab === 'effects' && motion ? (
        <div className="pbody">
          <EffectsPane />
        </div>
      ) : tab === 'content' ? (
        <div className="pbody">
          <ContentPane />
        </div>
      ) : (
        <div className="pbody">
          <LockNotice />
          <fieldset className="pset" disabled={locked}>
            {body}
          </fieldset>
        </div>
      )}
    </aside>
  );
}

/**
 * The conversation in the canvas, deck and motion column: the same tabs as the inspector with
 * Agent picked, then the record and the request bar's input. In a narrow host slot it floats like
 * the compact inspector does.
 */
function AgentPane() {
  const { t } = useTranslation();
  const compact = useStore((s) => s.compactInspector);
  return (
    <aside className="panel chat-pane" data-compact={compact || undefined} aria-label={t('common.pane.chat')}>
      {!compact && <SideResizer id="inspector" edge="start" name={t('common.pane.chat')} />}
      <InspectorTabs chat />
      <ChatBody />
    </aside>
  );
}

/** The column on the right: the inspector, the conversation's Agent tab, or the review's remarks while a review is open. */
export function RightPanel() {
  const pane = useStore((s) => s.pane);
  return pane === 'review' ? <ReviewPane /> : pane === 'chat' ? <AgentPane /> : <Inspector />;
}
