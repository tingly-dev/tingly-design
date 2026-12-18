import { useEffect } from 'react';
import { isBoardFile, parseCanvas, pngRevision, sandboxDoc, type FileState, type FromRuntime, type PngTask, type PngWorker, type ToRuntime } from '@dc/core';
import { api } from '../../api';
import { SERVER } from '../../base';
import { htmlLang } from '../../i18n';
import { dataUrlBlob } from '../../imageExport';
import { host, supports } from '../../sdk/runtime';
import { useStore } from '../../store';
import { contentValuesOf } from '../../contentValues';
import { installedFaces, installedOf } from '../ds/ds';
import { fontsForBoards } from './boardExport';

/** Use a separate runtime with only committed files. Never pick a board, clear selection or read the live DOM. */
async function draw(task: PngTask, signal: AbortSignal): Promise<Blob | 'changed' | 'failed'> {
  const state = useStore.getState();
  const { project, file, scale } = task;
  if (state.project !== project || !state.loaded || !isBoardFile(file) || (scale !== 1 && scale !== 2)) return 'changed';
  const saved: Record<string, FileState> = {};
  for (const [path, entry] of Object.entries(state.files)) if (entry.server) saved[path] = entry.server;
  if (await pngRevision(saved) !== task.revision) return 'changed';
  const board = parseCanvas(saved['canvas.json']?.content).boards[file];
  if (!board || board.hidden || !saved[file] || board.w * scale !== task.width || board.h * scale !== task.height || task.width * task.height > 32_000_000) return 'changed';
  const source = saved[file].content;
  const files = Object.fromEntries(Object.entries(saved).filter(([path]) => isBoardFile(path)).map(([path, entry]) => [path, entry.content]));
  const base = api.frameBase(project, state.assetRev);
  const committed = Object.fromEntries(Object.entries(saved).map(([path, server]) => [path, { server, pending: [] }]));
  const faces = installedFaces(installedOf({ ...state, files: committed, drafts: {}, previewEdits: {} }), base);
  // The same inlined web fonts the menu's export hands its frame: a picture in a foreignObject loads none of its own.
  const fontCss = await fontsForBoards([source, ...Object.values(files)].join('\n'), faces, base);
  signal.throwIfAborted();
  const frame = document.createElement('iframe');
  frame.sandbox.add('allow-scripts');
  frame.inert = true;
  frame.style.cssText = `position:fixed;left:-100000px;top:0;border:0;width:${board.w}px;height:${board.h}px;pointer-events:none`;
  const id = crypto.randomUUID();
  const send = (m: ToRuntime) => frame.contentWindow?.postMessage(m, '*');
  let requested = false;
  const result = await new Promise<Blob | 'failed'>(resolve => {
    const stop = () => done('failed');
    function done(value: Blob | 'failed') {
      signal.removeEventListener('abort', stop);
      window.removeEventListener('message', receive);
      frame.remove();
      resolve(value);
    }
    function receive(e: MessageEvent<FromRuntime>) {
      if (e.source !== frame.contentWindow || !e.data) return;
      const m = e.data;
      if (m.dc === 'ready') send({ dc: 'render', file, source, files, props: {}, mode: 'edit', selected: null, base, faces, content: contentValuesOf(useStore.getState()) });
      // The native runtime's exportPng, not the menu's download or any script supplied by the requester.
      if (!requested && m.dc === 'rendered' && m.file === file && m.source === source) {
        requested = true;
        send({ dc: 'export', id, scale, fontCss: fontCss || undefined, waitForAssets: true });
      }
      if (m.dc === 'error' && m.message) stop();
      if (m.dc === 'exported' && m.id === id) {
        try { done(m.dataUrl?.startsWith('data:image/png;base64,') ? dataUrlBlob(m.dataUrl) : 'failed'); }
        catch { stop(); }
      }
    }
    frame.srcdoc = sandboxDoc(SERVER, 'runtime', htmlLang());
    signal.addEventListener('abort', stop, { once: true });
    window.addEventListener('message', receive);
    document.body.append(frame);
  });
  const latest = useStore.getState();
  return latest.project === project && latest.assetRev === state.assetRev && latest.files === state.files ? result : 'changed';
}

async function listen(worker: PngWorker, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      const task = await worker.next(AbortSignal.any([signal, AbortSignal.timeout(25_000)]));
      if (!task) continue;
      if (task.project !== worker.project || !/^[0-9a-f-]{36}$/.test(task.id)) return;
      const value = await draw(task, AbortSignal.any([signal, AbortSignal.timeout(50_000)])).catch(() => 'failed' as const);
      if (!signal.aborted) await worker.reply(task.id, value, AbortSignal.any([signal, AbortSignal.timeout(8_000)]));
    } catch (e) {
      if (signal.aborted || [401, 403, 404].includes((e as { status: number }).status)) return;
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  }
}

export function usePngWorker() {
  const project = useStore(s => s.project);
  const worker = host?.pngWorker;
  useEffect(() => {
    if (!worker || worker.project !== project || !supports('export') || !window.isSecureContext) return;
    const controller = new AbortController();
    void listen(worker, controller.signal);
    return () => controller.abort();
  }, [project, worker]);
}
