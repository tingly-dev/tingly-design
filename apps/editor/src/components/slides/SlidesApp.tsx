import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { layoutFile } from '@dc/core';
import { deckOf, display, useSlideIds, useStore } from '../../store';
import { goToSlide } from './slides';
import { RightPanel } from '../panel/RightPanel';
import { ChatPane } from '../ChatPane';
import { PromptBar } from '../PromptBar';
import { ContextMenu, JournalPopover } from '../Overlays';
import { ExpandPanel } from '../ContentForm';
import { Present } from './Present';
import { stopPresent } from './presentState';
import { SlidesTopBar, TopLeft } from './SlidesBars';
import { Stage } from './Stage';
import { Strip } from './Strip';
import { watchSlides } from './selfCheck';

export function SlidesApp() {
  const loaded = useStore((s) => s.loaded);
  const pane = useStore((s) => s.pane);
  const chatOpen = useStore((s) => s.chatOpen);
  const panelOpen = pane === 'inspector' || pane === 'review';
  const present = useStore((s) => !!s.present);
  const slide = useStore((s) => s.slide);
  const layout = useStore((s) => s.layout);
  const ids = useSlideIds();
  const { t } = useTranslation();

  // keep the stage on a slide (or layout) that exists (another editor may delete it)
  useEffect(() => {
    if (!loaded) return;
    if (layout) {
      if (display(useStore.getState(), layoutFile(layout)) === undefined) useStore.setState({ layout: null });
      return;
    }
    if (!slide || !ids.includes(slide)) goToSlide(ids[0] ?? null);
  }, [loaded, slide, ids, layout]);

  // while Claude Code works on the deck, what it drew is looked at and reported back to it (.runs.json)
  useEffect(() => watchSlides(), []);

  useEffect(() => {
    const onFs = () => {
      if (!document.fullscreenElement && useStore.getState().present) stopPresent();
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    const title = deckOf(useStore.getState()).title;
    if (title) document.title = t('slides.docTitle', { title });
  });

  return (
    <>
    {!present && <SlidesTopBar />}
    <div className={`app slides${chatOpen && !present ? ' with-chat' : ''}`} data-mode={present ? 'play' : 'edit'}>
      {chatOpen && !present && <ChatPane />}
      <Strip />
      <main className="stage">
        <TopLeft />
        <Stage />
        {loaded && !present && <PromptBar />}
        <JournalPopover />
      </main>
      {panelOpen && !present && <RightPanel />}
      <ContextMenu />
      {!present && <ExpandPanel />}
      {present && <Present />}
    </div>
    </>
  );
}
