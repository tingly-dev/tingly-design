import { useStore } from '../../store';
import { PngRequestDialog } from './PngRequestDialog';
import { Canvas } from './Canvas';
import { CanvasTopBar, LeftBar, RightBar } from './Bars';
import { PromptBar } from '../PromptBar';
import { FocusView, MoveToBoardMenu, NoteFormatBar } from '../Overlays';
import { SendToDialog } from '../SendTo';
import { ExpandPanel } from '../ContentForm';
import { KindContext, KindJournal, KindPanel } from '../KindOverlays';
import { Toasts } from '../Toasts';

/** The canvas editor: boards on a stage with the bars, the panel and the prompt. */
export function CanvasApp() {
  const mode = useStore((s) => s.mode);
  const tool = useStore((s) => s.tool);
  const pane = useStore((s) => s.pane);
  return (
    <>
      <CanvasTopBar />
      {mode === 'edit' && <PngRequestDialog />}
      <div className={`app ${mode}`} data-tool={tool} data-mode={mode}>
        <main className="stage">
          <Canvas />
          <LeftBar />
          <RightBar />
          {mode === 'edit' && <PromptBar />}
          <KindJournal />
        </main>
        <KindPanel when={(pane === 'inspector' || pane === 'review' || pane === 'chat') && mode === 'edit'} />
        <KindContext />
        <SendToDialog />
        <MoveToBoardMenu />
        {mode === 'edit' && <ExpandPanel />}
        {mode === 'edit' && <NoteFormatBar />}
        <FocusView />
        <Toasts />
      </div>
    </>
  );
}
