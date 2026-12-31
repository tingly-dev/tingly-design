import { fileAgentGate } from './components/docs/fileDoc';
import { permissionModeOf } from './agentMode';
import { askConfirm } from './components/ConfirmDialog';
import { attr, describeChange, elementLabel, isFileDocProject, parseDc, withoutSent, type Attachment } from '@dc/core';
import { agentApi } from './agentApi';
import { t } from './i18n';
import { canvasOf, display, toast, useStore } from './store';
import type { LastRun } from './store/agent';

const get = useStore.getState;
const set = useStore.setState;

export function pointedInfo(file: string, tid: number | null) {
  const src = display(get(), file);
  if (src === undefined || tid === null) return null;
  const el = parseDc(src).elements[tid];
  if (!el) return null;
  const id = attr(el, 'id');
  return {
    handle: id ? '#' + id : '#dc' + tid,
    tag: el.tag,
    label: elementLabel(el),
    snippet: src.slice(el.range.start, Math.min(el.range.end, el.range.start + 1200)),
  };
}

/** Stop a run: the one named, or the one the feed shows. */
export function stopRun(run: LastRun = get().lastRun): void {
  const s = get();
  if (run?.kind === 'delegate' && s.project) void agentApi().stopDelegate(s.project, run.id).catch((e) => toast((e as Error).message, 'error'));
}

/**
 * Send a message into a running Claude Code turn (.design/chat-interject.md). The message
 * shows up at once with the server's own word for what happened; false puts the text back
 * in the box when it could not be handed over at all.
 */
export async function interjectDelegate(id: string, text: string): Promise<boolean> {
  const project = get().project;
  if (!project) return false;
  try {
    const { state } = await agentApi().delegateMessage(project, id, text);
    if (state === 'queued') toast(t('prompt.interject.queuedHint'), 'info');
    return true;
  } catch (e) {
    toast(t('prompt.interject.notDelivered', { reason: (e as Error).message }), 'error');
    return false;
  }
}

/**
 * Answer a request the agent made in a running turn: allow the tool once, for the rest of the
 * request, or refuse it (.design/agent-host-integration.md). The answer shows when the server
 * reports it; a failure says why.
 */
export async function answerRequest(runId: string, requestId: string, decision: { allow: boolean; scope?: 'once' | 'run'; answer?: string }): Promise<boolean> {
  const project = get().project;
  if (!project) return false;
  try {
    await agentApi().respondDelegate(project, runId, requestId, decision);
    return true;
  } catch (e) {
    toast(t('prompt.request.failed', { reason: (e as Error).message }), 'error');
    return false;
  }
}

/**
 * A canvas: the page in view when there are several (a request that names no place is for it), and a
 * canvas item the person selected (a note, a section, a link card), by its id in canvas.json. Told to
 * Claude Code, not echoed as the request (.design/canvas-sections.md).
 */
function canvasWhere(): string {
  const s = get();
  if (s.kind !== 'design') return '';
  const c = canvasOf(s);
  const lines: string[] = [];
  if (c.pages.length > 1) {
    const page = c.pages.find((p) => p.id === s.page) ?? c.pages[0];
    lines.push(`Viewing page "${page.name}" (id ${page.id}) of ${c.pages.length}.`);
  }
  const notes = s.selected.filter((x) => x.kind === 'note').map((x) => (x as { id: string }).id);
  if (s.selection?.kind === 'note' && !notes.includes(s.selection.id)) notes.push(s.selection.id);
  const named = notes
    .map((id) => {
      const n = c.notes[id];
      if (!n) return null;
      const kind = n.kind ?? 'sticky';
      const name = n.kind === 'section' ? n.name : n.kind === 'link' ? n.href : n.text?.slice(0, 60);
      return `${id} (${kind}${name ? `: "${name}"` : ''})`;
    })
    .filter(Boolean);
  if (named.length) lines.push(`Selected on the canvas (notes in canvas.json): ${named.join(', ')}.`);
  return lines.join('\n');
}

export interface DelegateOptions {
  /** what the person was looking at, told to Claude Code before the request but not shown as part of it */
  context?: string;
}

/** Hand a request to Claude Code. False when it could not start (the request is then still the person's to resend). */
export async function delegateToClaude(
  file: string | undefined,
  tid: number | null,
  prompt: string,
  attachments: Attachment[] = [],
  opts: DelegateOptions = {},
): Promise<boolean> {
  const project = get().project;
  if (!project) return false;
  // a Markdown file opened on its own: Claude Code gets the file only once the person allowed it (.design/standalone-markdown.md)
  if (!(await fileAgentGate(project, isFileDocProject(project), (name) => askConfirm(t('docs.fileAgent.title', { name }), t('docs.fileAgent.allow'), t('docs.fileAgent.body'))))) {
    toast(t('docs.fileAgent.notSent'));
    return false;
  }
  try {
    const journal = get()
      .journal.slice(-12)
      .map((j) => `- [${j.actor}] ${j.file}: ${j.summary}`);
    // a motion piece: where the person stopped, so "this" and "here" mean something; told to Claude Code, not echoed as the request
    const view = get().kind === 'motion' ? get().motionView : null;
    const where = view?.scene ? view.landed ? `Stopped at the start of scene ${view.scene} (looking at the whole page as it lands), viewing the ${view.format} format.` : `Stopped at ${(view.at / 1000).toFixed(1)} s into scene ${view.scene}, viewing the ${view.format} format.` : '';
    // settings the person changed by hand since the last run: Claude Code is told, whether or not they took the offer
    const changed = get().changes;
    const changes = changed.length ? `Settings the person changed since your last run:\n${changed.map((c) => `- ${describeChange(c)}`).join('\n')}` : '';
    const context = [where || canvasWhere(), changes, opts.context].filter(Boolean).join('\n\n');
    // the server continues the project's conversation unless its marker was cleared with "New conversation"
    const { id } = await agentApi().delegate(project, {
      prompt,
      ...(context ? { context } : {}),
      file,
      pointed: file ? pointedInfo(file, tid) : null,
      journal,
      permissionMode: permissionModeOf(project),
      ...(attachments.length ? { attachments: attachments.filter((a) => a.path).map((a) => ({ name: a.name, path: a.path })) } : {}),
    });
    // only what this request told Claude Code: a change made while it was being sent waits for the next one
    set((s) => ({ changes: s.changes.flatMap((c) => withoutSent(c, changed) ?? []), followUp: s.followUp && changed.includes(s.followUp) ? null : s.followUp }));
    return true;
  } catch (e) {
    toast(t('app.delegate.sendFailed', { error: (e as Error).message }), 'error');
    return false;
  }
}
