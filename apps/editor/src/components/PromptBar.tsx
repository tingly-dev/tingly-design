import { builtinEnabled } from '../sdk/runtime';
import { useTranslation } from 'react-i18next';
import { elementLabel, attr, type Attachment } from '@dc/core';
import { display, parsed, useCanvas, useStore } from '../store';
import { delegateToClaude } from '../claude';
import { KindRequestOptions, KindRequestSetup, useKindRequest } from './KindRequest';
import { RequestBar } from './RequestBar';
import { promptBoard } from './canvas/boardRead';

/** The request bar of canvas, slides and motion: the pointed-at target, handed to Claude Code. */
export function PromptBar() {
  const { t } = useTranslation();
  const sel = useStore((s) => s.selection);
  const health = useStore((s) => s.health);
  const canvas = useCanvas();

  const slides = useStore((s) => s.kind === 'slides');
  const motion = useStore((s) => s.kind === 'motion');
  const placeholder = slides ? t('prompt.placeholder.slides.claude') : motion ? t('prompt.placeholder.motion.claude') : t('prompt.placeholder.canvas.claude');
  const stageSlide = useStore((s) => s.slide);
  const stageScene = useStore((s) => s.motionView?.scene ?? null);
  const page = useStore((s) => s.page);
  const file =
    sel?.kind === 'el' || sel?.kind === 'board'
      ? sel.file
      : slides
        ? stageSlide
          ? `slides/${stageSlide}.html`
          : undefined
        : motion
          ? stageScene
            ? `scenes/${stageScene}.html`
            : undefined
          : promptBoard(canvas, page);
  const tid = sel?.kind === 'el' ? sel.tid : null;
  const pointed = useStore((s) => {
    if (!file || tid === null) return null;
    const src = display(s, file);
    const el = src ? parsed(src).elements[tid] : undefined;
    if (!el) return null;
    const id = attr(el, 'id');
    return `${id ? '#' + id : '#dc' + tid}|${el.tag}|${elementLabel(el)}`;
  });
  const [handle, tag, label] = pointed?.split('|') ?? [];
  const claude = useKindRequest();
  const disabled = !file || health?.claudeCli === false;
  const why = health?.claudeCli === false ? t('prompt.bar.noClaudeCli') : null;

  const send = async (req: string, files: Attachment[]): Promise<boolean> => {
    if (!file) return false;
    return delegateToClaude(file, tid, req, files);
  };

  if (!builtinEnabled('agent')) return null;
  return (
    <RequestBar
      variant="prompt"
      label={t('prompt.bar.label')}
      head={
        <span className="target" title={label}>
          {handle ? (
            <>
              <code>{handle}</code> &lt;{tag}&gt; {label}
            </>
          ) : file ? (
            slides ? (
              <>{t('prompt.target.slide', { name: file.replace(/^slides\/|\.html$/g, '') })}</>
            ) : motion ? (
              <>{t('prompt.target.scene', { name: file.replace(/^scenes\/|\.html$/g, '') })}</>
            ) : (
              <>{t('prompt.target.board', { name: canvas.boards[file]?.title || file })}</>
            )
          ) : slides ? (
            t('prompt.target.noSlides')
          ) : motion ? (
            t('prompt.target.noScenes')
          ) : (
            t('prompt.target.noBoards')
          )}
        </span>
      }
      options={<KindRequestOptions />}
      picker={why && <KindRequestSetup />}
      placeholder={why ?? placeholder}
      disabled={disabled}
      busyRun={claude.busyRun}
      busyText={claude.busyText}
      interjectable={claude.interjectable}
      onInterject={claude.onInterject}
      onSend={send}
    />
  );
}
