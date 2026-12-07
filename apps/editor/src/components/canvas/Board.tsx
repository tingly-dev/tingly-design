/**
 * The canvas artboard's entry: the one view that draws a board, and the exports the top bar, menus and
 * command line reach through this module. The pieces themselves live beside it — the component in
 * `boardView.tsx`, its exports in `boardExport.tsx`, the frame registry in `boardFrames.ts` and the
 * pure reads in `boardRead.ts`.
 */

export { BoardView } from './boardView';
export { canvasExportItems, copyPng, exportBoard, exportPng, pickBoard, savePng } from './boardExport';
