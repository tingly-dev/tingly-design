import { useStore } from '../../store';
import { Canvas } from './Canvas';
import { CanvasTopBar, LeftBar, RightBar } from './Bars';
import { FilesPane } from './FilesPane';
import { PromptBar } from '../PromptBar';
import { FocusView, MoveToBoardMenu, NoteFormatBar } from '../Overlays';
import { SendToDialog } from '../SendTo';
import { ExpandPanel } from '../ContentForm';
import { KindChat, KindContext, KindJournal, KindPanel } from '../KindOverlays';
import { Toasts } from '../Toasts';

/** The canvas editor: boards on a stage with the bars, the panel and the prompt. */
export function CanvasApp() {
  const mode = useStore((s) => s.mode);
  const tool = useStore((s) => s.tool);
  const pane = useStore((s) => s.pane);
  const chatOpen = useStore((s) => s.chatOpen);
  return (
    <>
      <CanvasTopBar />
      <div className={`app ${mode}${chatOpen ? ' with-chat' : ''}`} data-tool={tool} data-mode={mode}>
        <KindChat when={chatOpen && mode === 'edit'} />
        <main className="stage">
          <Canvas />
          <LeftBar />
          <RightBar />
          {mode === 'edit' && <PromptBar />}
          <KindJournal />
        </main>
        <KindPanel when={(pane === 'inspector' || pane === 'review') && mode === 'edit'} />
        {pane === 'files' && mode === 'edit' && <FilesPane />}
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
