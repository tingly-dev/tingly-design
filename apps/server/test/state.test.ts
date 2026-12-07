import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

/**
 * The server's mutable project state lives in one module. A second copy of a map or set would split
 * links, folder members, write locks or the set of our own writes, so the declaration is checked here
 * rather than left to a reviewer to notice.
 */
const SINGLETONS = ['links', 'aliases', 'memberNames', 'folders', 'memberOf', 'locks', 'ownWrites'];

describe('project state', () => {
  it('declares the mutable maps and sets only in store/state.ts', async () => {
    const state = await readFile(new URL('../src/store/state.ts', import.meta.url), 'utf8');
    for (const name of SINGLETONS) expect(state, name).toMatch(new RegExp(`^(?:export )?(?:const|let) ${name}\\b`, 'm'));

    const others = ['../src/store.ts'];
    const dir = new URL('../src/store/', import.meta.url);
    for (const f of await readdir(dir)) if (f.endsWith('.ts') && f !== 'state.ts') others.push(`../src/store/${f}`);
    for (const file of others) {
      const text = await readFile(new URL(file, import.meta.url), 'utf8');
      for (const name of SINGLETONS) expect(text, `${file}: ${name}`).not.toMatch(new RegExp(`^(?:export )?(?:const|let) ${name}\\b`, 'm'));
    }
  });
});
