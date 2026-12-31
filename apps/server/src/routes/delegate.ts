import type { Hono } from 'hono';
import { claudeCliReady } from './shared';
import { checkUploads, settingsProject, type AgentDecision } from '@dc/core';
import { HttpError, kindOf, projectDir, readFolder } from '../store';
import { readTranscript } from '../transcript';
import { delegateRespond, extendLease, forgetConversation, delegateMessage, giveBackLease, hostBrief, isDelegateRunning, leaseHeld, readConversation, startDelegate, stopDelegate, takeLease, type DelegateRequest } from '../delegate';
import { logWarn } from '../log';
import { imageState } from '../imagegen';
import { langOf, trOf } from '../i18n';
import { markUploadsSent } from '../pendingUploads';

/** Claude Code delegation. */
export function registerDelegate(app: Hono): void {
  app.post('/api/projects/:p/delegate', async (c) => {
    const p = c.req.param('p');
    projectDir(p);
    if (!claudeCliReady()) {
      logWarn('delegate.unavailable', { project: p, reason: 'claude CLI not found' });
      return c.json({ error: trOf(c)('errors.noClaudeCli') }, 501);
    }
    const req = await c.req.json<DelegateRequest>();
    if (!req.prompt?.trim()) throw new HttpError(400, 'promptMissing');
    // a host's agent holds the project (a lease): the built-in one waits for it
    if (leaseHeld(p)) throw new HttpError(409, 'agentHeld');
    const bad = checkUploads(req.attachments);
    if (bad) throw new HttpError(400, 'badRequest', { detail: bad });
    markUploadsSent(p, req.attachments);
    const kind = (await kindOf(projectDir(p))) ?? 'design';
    // the settings are read here, not trusted from the caller: they are what the project has now
    const files = Object.fromEntries(Object.entries(await readFolder(projectDir(p))).map(([f, s]) => [f, s.content]));
    req.settings = settingsProject(kind, files);
    return c.json({ id: startDelegate(p, req, kind, langOf(c), (await imageState(p)).on) });
  });

  /** The Claude Code conversation the project keeps: the next request continues it unless it asks for a new one. */
  app.get('/api/projects/:p/conversation', (c) => {
    const p = c.req.param('p');
    projectDir(p);
    return c.json(readConversation(p));
  });

  /** What was said and done in the project, newest turns last (.design/chat-panel.md). */
  app.get('/api/projects/:p/transcript', (c) => {
    const p = c.req.param('p');
    projectDir(p);
    // a turn the server lost with its process (a restart, a crash) is not still running
    const now = Date.now();
    return c.json(
      readTranscript(p).map((turn) =>
        turn.state === 'running' && turn.agent === 'claude' && now - turn.startedAt > 20_000 && !isDelegateRunning(turn.id)
          ? { ...turn, state: 'error' as const, answer: turn.answer ?? trOf(c)('prompt.run.interrupted') }
          : turn,
      ),
    );
  });

  app.delete('/api/projects/:p/conversation', (c) => {
    const p = c.req.param('p');
    projectDir(p);
    forgetConversation(p);
    return c.json({ ok: true });
  });

  app.delete('/api/projects/:p/delegate/:id', (c) => {
    const p = c.req.param('p');
    projectDir(p);
    if (!stopDelegate(p, c.req.param('id'))) throw new HttpError(404, 'taskFinished');
    return c.json({ ok: true });
  });

  /** A message sent into a running turn (.design/chat-interject.md): 'sent' into the process, or queued for the next turn. */
  app.post('/api/projects/:p/delegate/:id/message', async (c) => {
    const p = c.req.param('p');
    projectDir(p);
    const body = await c.req.json<{ text?: string }>().catch(() => ({ text: '' }));
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) throw new HttpError(400, 'promptMissing');
    const state = delegateMessage(p, c.req.param('id'), text);
    if (!state) throw new HttpError(404, 'taskFinished');
    return c.json({ ok: true, state });
  });

  /** Answer a request the agent made in a running turn: allow or refuse a tool it was not given (.design/agent-host-integration.md). */
  app.post('/api/projects/:p/delegate/:id/respond', async (c) => {
    const p = c.req.param('p');
    projectDir(p);
    const body = await c.req.json<{ requestId?: unknown; allow?: unknown; scope?: unknown; message?: unknown; answer?: unknown }>().catch(() => ({}) as Record<string, unknown>);
    if (typeof body.requestId !== 'string' || typeof body.allow !== 'boolean') throw new HttpError(400, 'badRequest', { detail: 'requestId, allow' });
    const decision: AgentDecision = {
      allow: body.allow,
      ...(body.scope === 'run' || body.scope === 'once' ? { scope: body.scope as 'run' | 'once' } : {}),
      ...(typeof body.message === 'string' && body.message.trim() ? { message: body.message.trim().slice(0, 500) } : {}),
      ...(typeof body.answer === 'string' ? { answer: body.answer.slice(0, 2000) } : {}),
    };
    if (!delegateRespond(p, c.req.param('id'), body.requestId, decision)) throw new HttpError(404, 'requestGone');
    return c.json({ ok: true });
  });

  /**
   * What a host's own agent starts with (.design/agent-host-integration.md §6.3): the same prompt, system
   * prompt and tools as a built-in run, for an agent that has the project folder and the skills.
   */
  app.post('/api/projects/:p/agent/brief', async (c) => {
    const p = c.req.param('p');
    const dir = projectDir(p);
    const ask = await c.req.json<DelegateRequest>().catch(() => ({}) as DelegateRequest);
    if (typeof ask.prompt !== 'string' || !ask.prompt.trim()) throw new HttpError(400, 'promptMissing');
    const bad = checkUploads(ask.attachments);
    if (bad) throw new HttpError(400, 'badRequest', { detail: bad });
    markUploadsSent(p, ask.attachments);
    const kind = (await kindOf(dir)) ?? 'design';
    const files = Object.fromEntries(Object.entries(await readFolder(dir)).map(([f, s]) => [f, s.content]));
    const brief = hostBrief(p, { prompt: ask.prompt, file: ask.file, pointed: ask.pointed, journal: ask.journal, context: ask.context, attachments: ask.attachments, settings: settingsProject(kind, files) }, kind, langOf(c));
    return c.json(brief);
  });

  /** A host's agent takes the project while it works: the editor's run and outside edits wait, its writes are credited to the agent. */
  app.post('/api/projects/:p/agent/lease', async (c) => {
    const p = c.req.param('p');
    projectDir(p);
    const body = await c.req.json<{ participant?: unknown; ttlMs?: unknown }>().catch(() => ({}) as Record<string, unknown>);
    const lease = takeLease(p, body.participant, body.ttlMs);
    if (!lease) throw new HttpError(409, 'agentHeld');
    return c.json(lease);
  });

  app.post('/api/projects/:p/agent/lease/:id', async (c) => {
    const p = c.req.param('p');
    projectDir(p);
    const body = await c.req.json<{ ttlMs?: unknown }>().catch(() => ({}) as Record<string, unknown>);
    const lease = extendLease(p, c.req.param('id'), body.ttlMs);
    if (!lease) throw new HttpError(404, 'leaseGone');
    return c.json(lease);
  });

  app.delete('/api/projects/:p/agent/lease/:id', (c) => {
    const p = c.req.param('p');
    projectDir(p);
    if (!giveBackLease(p, c.req.param('id'))) throw new HttpError(404, 'leaseGone');
    return c.json({ ok: true });
  });
}
