/**
 * `tingly-design open ./README.md`: a Markdown file opened where it lives, as a doc whose one tab is the
 * file (`store/fileDocs.ts`, `.design/standalone-markdown.md`). This is the part the command line and the
 * routes use: opening by path (only with this process's secret, `.server.json`), and Claude Code's
 * permission to touch the file, asked on first use.
 */
import { timingSafeEqual } from 'node:crypto';
import { basename } from 'node:path';
import { openToken } from './running';
import { fileDocOf, forgetOpened, openFileDoc, setFileAgent } from './store/fileDocs';

export { openToken, fileDocOf, forgetOpened, setFileAgent };

/** The command line read `.server.json`'s secret: it runs on this machine as this user, so it may name a path. */
export function openTokenMatches(given: string | undefined): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(openToken());
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Open `path` (absolute) as a doc: the project to show and the file's name. */
export async function openMarkdownFile(path: string): Promise<{ project: string; name: string }> {
  const doc = openFileDoc(path);
  return { project: doc.project, name: basename(doc.file) };
}
