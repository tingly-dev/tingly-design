import { createProjectArchive } from '@dc/editor-kit/projectArchive';
import { api } from './api';
import { showPptxResult } from './components/ProjectImportResult';

/** Resolve the current client at invocation: an SDK mount replaces the SPA client. */
export function saveProjectArchive(project: string, full: boolean) {
  return createProjectArchive(api, showPptxResult).saveProjectArchive(project, full);
}

export function saveClaudeDesign(project: string) {
  return createProjectArchive(api, showPptxResult).saveClaudeDesign(project);
}
