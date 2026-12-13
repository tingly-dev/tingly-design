import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parsePngRequest, runPngRequest, type PngRequest } from '@dc/core';
import { canvasOf, display, toast, useStore } from '../../store';
import { headlessActive } from '../../headlessSink';
import { downloadUrl } from '../../local';
import { outsideEditor } from '../../sdk/runtime';
import { Dialog } from '../Dialog';
import { boardStem, exportPng } from './boardExport';
import { onPage } from './view';

interface Prompt {
  request: PngRequest;
  approve?: () => void;
  cancel: () => void;
}

/** Only a person's paste in the open canvas can ask. No clipboard polling, session discovery or return channel. */
export function PngRequestDialog() {
  const { t } = useTranslation();
  const project = useStore(s => s.project);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  useEffect(() => {
    let active: AbortController | undefined;
    const paste = (e: ClipboardEvent) => {
      if (!project || !e.isTrusted || e.defaultPrevented || outsideEditor(e) || headlessActive() || e.clipboardData?.files.length) return;
      if (document.querySelector('[role="dialog"]') || [e.target, document.activeElement].some(el =>
        el instanceof HTMLElement && (el.isContentEditable || el.closest('input,textarea,select')))) return;
      const code = e.clipboardData?.getData('text/plain').trim();
      if (!code?.startsWith('td-png:')) return;
      e.preventDefault();
      if (active) return;
      const request = parsePngRequest(code);
      if (!request) return toast(t('canvas.pngRequest.invalid'), 'error');
      if (!window.crypto?.subtle) return toast(t('canvas.pngRequest.secure'), 'error');
      const controller = new AbortController();
      active = controller;
      const cancel = () => controller.abort();
      const { file } = request;
      const revision = useStore.getState().assetRev;
      void runPngRequest(request, {
        current() {
          const s = useStore.getState();
          if (headlessActive() || s.assetRev !== revision || !s.loaded || s.project !== project || s.mode !== 'edit') return;
          const c = canvasOf(s);
          const target = c.boards[file];
          if (!target || target.hidden || !onPage(c, target.page, s.page)) return;
          const canvas = display(s, 'canvas.json');
          const board = display(s, file);
          if (canvas && board) return { project, canvas, board };
        },
        approve: () => new Promise(resolve => {
          setPrompt({ request, cancel, approve: () => {
            setPrompt({ request, cancel });
            resolve(true);
          } });
        }),
        render: (board, scale) => exportPng(board, scale, undefined, controller.signal),
        save: png => downloadUrl(`${boardStem(file)}${request.scale === 2 ? '@2x' : ''}.png`, png),
      }, controller.signal).then(result => {
        if (active !== controller) return;
        active = undefined;
        controller.abort();
        setPrompt(null);
        if (result === 'changed' || result === 'expired') toast(t(`canvas.pngRequest.${result}`), 'error');
        if (result === 'failed') toast(t('canvas.export.failed'), 'error');
      });
    };
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('paste', paste);
      active?.abort();
      active = undefined;
      setPrompt(null);
    };
  }, [project, t]);
  if (!prompt) return null;
  const { request, approve, cancel } = prompt;
  return (
    <Dialog className="confirmdlg" label={t(approve ? 'canvas.pngRequest.title' : 'canvas.pngRequest.busy')} onClose={cancel}
      actions={<>
        <button type="button" className="btn outline" onClick={cancel}>{t('common.cancel')}</button>
        {approve && <button type="button" className="btn primary" onClick={approve}>{t('canvas.pngRequest.download')}</button>}
      </>}>
      <p>{t('canvas.pngRequest.detail', { project, file: request.file, scale: request.scale })}</p>
    </Dialog>
  );
}
