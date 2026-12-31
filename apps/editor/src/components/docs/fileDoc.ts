import { create } from 'zustand';
import type { BackendCapabilities, DocJson } from '@dc/core';
import { apiAuth, browserTransport } from '../../api';
import { withhold } from '../../sdk/runtime';

/**
 * A Markdown file opened on its own, as a doc (`.design/standalone-markdown.md`): `doc.json` names the
 * file (`file`), the one tab is the file itself and the doc's state lives in the server's own folder.
 * What the editor does differently is here: what it turns off while such a doc is open, and Claude
 * Code's permission to read and edit the file, asked the first time a request is sent.
 */

export const isFileDoc = (d: DocJson): boolean => typeof d.file === 'string';

/** What reaches past the file: the editor leaves these out, and the server refuses them anyway (`routes/markdownFile.ts`). */
const CAPS: (keyof BackendCapabilities)[] = [
  'createProject', 'duplicateProject', 'renameProject', 'trashProject', 'entries', 'assetList', 'upload', 'keepUpload', 'discardUpload', 'git',
  'archive', 'archiveFull', 'importArchive', 'importClaudeDesign', 'claudeDesign', 'linkedPages', 'query', 'templates', 'content', 'convertMotion',
];
const METHODS = [
  'createProject', 'duplicateProject', 'trashProject', 'patchProject', 'upload', 'keepUpload', 'discardUpload', 'entries', 'entryBytes', 'assets', 'git', 'stages',
  'commit', 'restoreStage', 'archive', 'importArchive', 'claudeDesign', 'linkSources', 'linkCheck', 'linkPage', 'linkPoster', 'linkRefresh',
  'linkUndo', 'linkUnlink', 'convertMotion', 'query', 'references', 'setReferences', 'imageState', 'setImageState',
];

/** Turn those off while a file doc is open; the returned function turns them back on. */
export const withholdForFileDoc = (): (() => void) => withhold(CAPS, METHODS);

type Consent = 'allowed' | 'denied' | null;

interface FileAgentState {
  /** what the server keeps for this file, once read */
  agent: Consent | undefined;
  /** the file's name, for the question */
  name: string;
}

export const useFileAgent = create<FileAgentState>(() => ({ agent: undefined, name: '' }));

const transport = () => browserTransport({ tokenSource: () => apiAuth.token });
const route = (project: string) => `api/projects/${encodeURIComponent(project)}/file-agent`;

/** Read the file's answer for the open project (a file doc only). */
export async function loadFileAgent(project: string): Promise<void> {
  const r = await transport().call(route(project));
  if (r.ok) useFileAgent.setState({ agent: ((await r.json()) as { agent: Consent }).agent });
}

/** Record the person's answer. */
export async function setFileAgent(project: string, allow: boolean): Promise<void> {
  const r = await transport().call(route(project), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ allow }) });
  if (r.ok) useFileAgent.setState({ agent: ((await r.json()) as { agent: Consent }).agent });
}

/**
 * Before a request to Claude Code on a file doc: true when it may go. Until the person allows it, the
 * question is asked and nothing is sent — not the request, not the file's words. A doc project passes.
 */
export async function fileAgentGate(project: string, fileDoc: boolean, ask: (name: string) => Promise<boolean>): Promise<boolean> {
  if (!fileDoc) return true;
  if (useFileAgent.getState().agent === undefined) await loadFileAgent(project).catch(() => {});
  if (useFileAgent.getState().agent === 'allowed') return true;
  const allow = await ask(useFileAgent.getState().name);
  await setFileAgent(project, allow);
  return allow && useFileAgent.getState().agent === 'allowed';
}
