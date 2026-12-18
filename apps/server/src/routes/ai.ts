import type { Hono } from 'hono';
import { sanitizeSaved, validBaseUrl, type AiCard, type KeyFrom } from '@dc/core';
import { HttpError, kindOf, projectDir } from '../store';
import { publish } from '../hub';
import { claudeCommand, findClaude, testClaudeEndpoint } from '../claudeBin';
import { aiResolved, boxReachable, resetClaude, saveAi, withKeyFrom } from '../aiconfig';
import { generateImage, imageState, setProjectImageOn } from '../imagegen';
import { trOf } from '../i18n';

const aiDraft = (b: Record<string, unknown>) => {
  const d = sanitizeSaved(b);
  for (const k of ['claudeBaseUrl', 'imageBaseUrl'] as const) if (b[k] && !validBaseUrl(d[k] ?? '')) throw new HttpError(400, 'badBaseUrl');
  return d;
};

/** `keyFrom`: {claude: 'image'} hands the image card's token to Claude Code's Tingly Box tab, once, at save (nothing stays linked). */
const keyFromOf = (b: Record<string, unknown>): KeyFrom => {
  const out: KeyFrom = {};
  const cards = ['claude', 'image'] as const;
  const from = (b.keyFrom && typeof b.keyFrom === 'object' ? b.keyFrom : {}) as Record<string, unknown>;
  for (const to of cards) if (cards.includes(from[to] as AiCard)) out[to] = from[to] as AiCard;
  return out;
};

/** A picture's switch is kept in the project's folder: reading or writing it for a project that is not there is a refusal. */
const existingProject = async (p: string): Promise<void> => {
  if (!(await kindOf(projectDir(p)))) throw new HttpError(404, 'noProject', { name: p });
};

/** AI settings and images. */
export function registerAi(app: Hono): void {
  // ---------------------------------------------------------------- AI settings

  /** What the settings dialog shows. The key never leaves the server: only whether one is set, and where it came from. */
  app.get('/api/ai-config', async (c) => {
    const boxUp = await boxReachable();
    const found = claudeCommand();
    return c.json({
      ...aiResolved(),
      claudeCli: found.path !== null,
      claudeFound: { ok: found.path !== null, path: found.path, version: found.version ?? '', source: found.source, stale: found.stale },
      box: { reachable: boxUp },
    });
  });

  /** Whether a `claude` command (a path, or a name; empty means let the editor look for one) runs: the dialog asks before it saves. */
  app.post('/api/ai-config/claude-command', async (c) => {
    const b = await c.req.json<{ command?: unknown }>().catch(() => ({}) as { command?: unknown });
    const found = findClaude(typeof b.command === 'string' ? b.command : '', 'saved');
    return c.json({ ok: found.path !== null, path: found.path, version: found.version ?? '', source: found.source, stale: found.stale });
  });

  app.put('/api/ai-config', async (c) => {
    const b = await c.req.json<Record<string, unknown>>();
    await saveAi(aiDraft(b), { reset: b.reset === true, keyFrom: keyFromOf(b) });
    return c.json({ ok: true });
  });

  /** Forget the Claude Code connection; the endpoint resolves again from the environment (or its default). */
  app.delete('/api/ai-config/claude', async (c) => {
    await resetClaude();
    return c.json({ ok: true });
  });

  /** Tries the Claude Code connection with what is in the dialog, saved or not: `claude --version` or one GET. */
  app.post('/api/ai-config/test-claude', async (c) => {
    const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
    const draft = withKeyFrom(aiDraft(b), keyFromOf(b));
    return c.json(await testClaudeEndpoint(draft));
  });

  // ---------------------------------------------------------------- images

  /** Make a picture from a prompt, or change one in the project (`edit`), and keep it under uploads/. Claude Code reaches this through scripts/image-gen.mjs. */
  app.post('/api/projects/:p/images', async (c) => {
    const p = c.req.param('p');
    projectDir(p);
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
    const str = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : undefined);
    const out = await generateImage(p, { prompt: str('prompt') ?? '', size: str('size'), quality: str('quality'), edit: str('edit') });
    publish(p, { type: 'assets', path: out.path });
    return c.json(out);
  });

  /** Whether pictures can be made in this project: configured in the settings, allowed globally, and not switched off for the project. */
  app.get('/api/projects/:p/image-gen', async (c) => {
    const p = c.req.param('p');
    await existingProject(p);
    return c.json(await imageState(p));
  });

  app.put('/api/projects/:p/image-gen', async (c) => {
    const p = c.req.param('p');
    await existingProject(p);
    const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
    await setProjectImageOn(p, b.enabled !== false);
    return c.json(await imageState(p));
  });
}
