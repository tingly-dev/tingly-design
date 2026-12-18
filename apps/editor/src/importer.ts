import * as kit from '@dc/editor-kit/importer';
import { api } from './api';

/**
 * The import helpers live in @dc/editor-kit; this path wires them to this window's client, so
 * call sites keep their import and the package never learns about the editor's `api.ts`.
 */
export const { readPicked, pickedFromText, droppedFiles, readPage, expandZips } = kit;
export const keepPicked = (project: string, picked: kit.Picked, name: string) => kit.keepPicked(api, project, picked, name);
export const writePage = (project: string, picked: kit.Picked, page: Awaited<ReturnType<typeof kit.readPage>>, title: string) =>
  kit.writePage(api, project, picked, page, title);
export const importPicked = (picked: kit.Picked, name: string, title: string, onStep: (s: kit.ImportStep) => void) =>
  kit.importPicked(api, picked, name, title, onStep);
export type { Picked, ImportStep, ImportResult } from '@dc/editor-kit/importer';
