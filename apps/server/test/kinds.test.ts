import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { INDEX_FILE, kindOfFiles, PROJECT_KINDS, projectKind, WIZARD_KINDS } from '@dc/core';
import { FORMATS, KINDS, SKILLS } from '../src/commands';
import { kindOf, kindOfSync } from '../src/store/paths';

it('keeps the six wire names, wizard order and CLI spellings in step', () => {
  expect(PROJECT_KINDS).toEqual(['design', 'slides', 'design-system', 'dashboard', 'docs', 'motion']);
  expect(WIZARD_KINDS).toEqual(['canvas', 'slides', 'design-system', 'dashboard', 'doc', 'motion']);
  expect(WIZARD_KINDS.map(word => KINDS[word])).toEqual(PROJECT_KINDS);
  expect(Object.keys(KINDS)).toEqual(['canvas', 'slides', 'design-system', 'dashboard', 'doc', 'docs', 'motion']);
  expect(KINDS.docs).toBe('docs');
  for (const kind of PROJECT_KINDS) expect(projectKind([INDEX_FILE[kind]])).toBe(kind);
  for (const table of [INDEX_FILE, FORMATS, SKILLS]) expect(new Set(Object.keys(table))).toEqual(new Set(PROJECT_KINDS));
});

it('detects the same kind in archives and on disk, including mixed folders in priority order', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kind-'));
  const files = new Set(Object.values(INDEX_FILE));
  try {
    for (const file of files) await writeFile(join(dir, file), '{}');
    for (const kind of ['slides', 'dashboard', 'docs', 'motion', 'design', 'design-system'] as const) {
      expect(kindOfFiles(files)).toBe(kind);
      expect(await kindOf(dir)).toBe(kind);
      expect(kindOfSync(dir)).toBe(kind);
      files.delete(INDEX_FILE[kind]);
      await unlink(join(dir, INDEX_FILE[kind]));
    }
    expect(files.size).toBe(0);
    expect(await kindOf(dir)).toBeNull();
  } finally {
    await rm(dir, { recursive: true });
  }
});
