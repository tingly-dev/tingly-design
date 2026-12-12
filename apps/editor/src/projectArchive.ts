import { createProjectArchive } from '@dc/editor-kit/projectArchive';
import { api } from './api';
import { showPptxResult } from './components/ProjectImportResult';

/** Saving and opening whole projects lives in @dc/editor-kit; this path wires the client and the result dialog. */
const archive = createProjectArchive(api, showPptxResult);
export const { saveProjectArchive, saveClaudeDesign, isProjectImportFile, importProjectFile, chooseProjectArchive } = archive;
export type { ProjectImportFormat } from '@dc/editor-kit/projectArchive';
