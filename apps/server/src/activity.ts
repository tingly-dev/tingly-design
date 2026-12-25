// What an agent that is not a delegated run is looking at: the MCP and command-line read tools say so, and every open
// editor marks it (`.design/live-pointers.md` §8). Best effort: a failed announcement never fails the tool.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Participant, ReadWhat } from '@dc/core';
import type { Ctx, Project } from './commandContext';
import { publish } from './hub';
import { findEditor, call } from './running';

/** Any agent that reads through the tools: one participant, told from Claude Code's own delegated run. */
export const TOOL_AGENT: Participant = { id: 'mcp', actor: 'external' };

/** The file a `pick` names in a project, when it is one a page has (the id or file name as written); '' for the project as a whole. */
export function fileOfPick(p: Project, pick: string | undefined): string {
  const x = pick?.trim();
  if (!x || /[\\]|\.\./.test(x)) return '';
  const candidates: Record<string, string[]> = {
    design: [x, `${x}.dc.html`],
    slides: [`slides/${x}.html`],
    docs: [`tabs/${x}.md`],
    motion: [`scenes/${x}.html`],
  };
  return (candidates[p.kind] ?? []).find((f) => existsSync(join(p.dir, f))) ?? '';
}

/** Tell the editors of `p` that an agent is reading `file` ('' = the project as a whole). */
export async function announceRead(ctx: Ctx, p: Project, what: ReadWhat, file = ''): Promise<void> {
  try {
    const target = { file };
    if (ctx.inServer) return publish(p.name, { type: 'pointer', participant: TOOL_AGENT, target, mode: 'read', what });
    const running = await findEditor();
    if (running) await call(running, `/api/projects/${encodeURIComponent(p.name)}/pointer`, ctx.lang, { participant: TOOL_AGENT, file, mode: 'read', what });
  } catch {
    // nobody is watching, or the project is not one the editor lists
  }
}
