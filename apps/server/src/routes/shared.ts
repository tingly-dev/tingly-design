import { DS_TOKENS, isDsSource, type Actor } from '@dc/core';
import { claudeAvailable } from '../delegate';
import { publish, record } from '../hub';
import { HttpError, kindOf, projectDir, readOne, regenDs, writeAtomic } from '../store';

/** Whether the Claude Code command is on this machine (looked for again when the setting changes, or a few seconds after it was not found). */
export function claudeCliReady(): boolean {
  return claudeAvailable();
}

/**
 * A design system's source changed (tokens.json, the index, a component's files, an asset, a
 * section): rebuild what the page generates from them (tokens.css, manifest.json, the api/ cards,
 * the README appendix) and tell every editor. `rel` undefined rebuilds unconditionally (opening).
 */
export async function afterDsChange(p: string, actor: Actor, rel?: string): Promise<void> {
  if (rel !== undefined && rel !== DS_TOKENS && !isDsSource(rel)) return;
  if ((await kindOf(projectDir(p))) !== 'design-system') return;
  for (const g of await regenDs(p)) {
    if (g.content === null) publish(p, { type: 'delete', path: g.path, actor });
    else publish(p, { type: 'file', path: g.path, content: g.content, version: g.version!, actor });
  }
}

/** Read a JSON index, change it, write it back as one versioned edit everyone sees. */
export async function editIndex(p: string, rel: string, fn: (json: Record<string, unknown>) => void, summary: string): Promise<void> {
  const cur = await readOne(p, rel);
  let json: Record<string, unknown> = {};
  try {
    json = cur ? JSON.parse(cur.content) : {};
  } catch {
    throw new HttpError(409, 'invalidJson', { path: rel });
  }
  fn(json);
  const content = JSON.stringify(json, null, 2) + '\n';
  if (cur?.content === content) return;
  const version = await writeAtomic(p, rel, content);
  publish(p, { type: 'file', path: rel, content, version, actor: 'human' });
  await record(p, { actor: 'human', file: rel, summary, version });
}
