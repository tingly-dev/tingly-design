import type { Context, Hono, Next } from 'hono';
import { HttpError, safeRel } from '../store';
import { fileDocOf, openMarkdownFile, openTokenMatches, setFileAgent } from '../markdownFiles';
import { fileDocWritable } from '../store/fileDocs';

/**
 * A Markdown file opened where it lives, as a doc (`store/fileDocs.ts`, `.design/standalone-markdown.md`).
 * `POST /api/md/open` takes a path from the command line alone, which proves it runs on this machine
 * with the secret this process wrote into `.server.json`; the browser only ever has the doc's name.
 */
export function registerMarkdownFiles(app: Hono): void {
  app.post('/api/md/open', async (c) => {
    if (!openTokenMatches(c.req.header('x-dc-open-token'))) throw new HttpError(403, 'markdownOpenRefused');
    const { path } = (await c.req.json().catch(() => ({}))) as { path?: unknown };
    if (typeof path !== 'string') throw new HttpError(400, 'markdownPathNotAbsolute');
    return c.json(await openMarkdownFile(path));
  });

  /** Whether Claude Code may read and edit the file: asked the first time a request is sent, then remembered. */
  app.get('/api/projects/:p/file-agent', (c) => {
    const doc = fileDocOf(c.req.param('p'));
    if (!doc) throw new HttpError(404, 'noProject', { name: c.req.param('p') });
    return c.json({ agent: doc.agent });
  });
  app.post('/api/projects/:p/file-agent', async (c) => {
    const doc = fileDocOf(c.req.param('p'));
    if (!doc) throw new HttpError(404, 'noProject', { name: c.req.param('p') });
    const { allow } = (await c.req.json().catch(() => ({}))) as { allow?: unknown };
    if (typeof allow !== 'boolean') throw new HttpError(400, 'badRequest', { detail: 'allow' });
    return c.json({ agent: setFileAgent(doc, allow).agent });
  });
}

/**
 * What a file doc answers: reading and writing the doc, its pictures, history and versions, its look,
 * exports, and Claude Code once the person allowed it. Everything that would reach past the file —
 * uploads, the files pane, git, project zips, new or linked projects, conversions — is refused here,
 * whatever the editor shows.
 */
const ALLOWED: [string, RegExp][] = [
  ['GET', /^(files|events|journal|raw\/.*|history(\/item|\/deleted)?|versions(\/[^/]+)?|conversation|transcript|image-gen|references|file-agent|design-systems\/source|render\/.*)$/],
  ['POST', /^(pointer|history|versions|versions\/[^/]+\/restore|delegate|delegate\/[^/]+\/(message|respond)|file-agent|design-systems|design-systems\/check|render|export-report)$/],
  ['PUT', /^(file|runs|look\/[^/]+)$/],
  ['DELETE', /^(conversation|delegate\/[^/]+|design-systems)$/],
];

export async function fileDocGuard(c: Context, next: Next): Promise<Response | void> {
  const p = c.req.param('p');
  const doc = p ? fileDocOf(p) : null;
  if (!doc) return next();
  const rest = c.req.path.replace(/^.*?\/api\/projects\/[^/]+\//, '');
  const method = c.req.method === 'HEAD' ? 'GET' : c.req.method;
  if (!ALLOWED.some(([m, re]) => m === method && re.test(rest))) throw new HttpError(403, 'fileDocNotHere');
  if (method === 'PUT' && rest === 'file' && !fileDocWritable(safeRel(c.req.query('path') ?? ''))) throw new HttpError(403, 'fileDocNotHere');
  // nothing of the file goes to Claude Code before the person said yes (`.design/standalone-markdown.md`)
  if (method === 'POST' && rest.startsWith('delegate') && doc.agent !== 'allowed') throw new HttpError(403, 'fileAgentNeedsConsent');
  return next();
}
