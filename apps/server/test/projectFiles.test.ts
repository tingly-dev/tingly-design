import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isNestedProjectFolder, isProjectFilePath, projectFileRules } from '@dc/core';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

// The same tree and listings as go/project_files_test.go (go/testdata/project-files.json).
let root: string;
let fixture: { files: string[]; expect: { versions: string[]; filesPane: string[] }; paths: { path: string; view: boolean; share: boolean }[]; folders: { name: string; entries: string[]; nested: boolean }[] };
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'pfiles-'));
  vi.stubEnv('DC_PROJECTS', root);
  fixture = JSON.parse(await readFile(new URL('../../../go/testdata/project-files.json', import.meta.url), 'utf8'));
  for (const f of fixture.files) {
    await mkdir(dirname(join(root, 'demo', f)), { recursive: true });
    await writeFile(join(root, 'demo', f), 'x');
  }
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('versions lists the files the fixture says', async () => {
  const { scanPaths } = await import('../src/versions');
  expect(await scanPaths('demo')).toEqual(fixture.expect.versions);
});

it('the files pane lists the files the fixture says', async () => {
  const { listProjectEntries } = await import('../src/store/files');
  expect((await listProjectEntries('demo')).map((e) => e.path).sort()).toEqual(fixture.expect.filesPane);
});

it("Go's generated rules are core's (node --import tsx go/script/blank.mjs regenerates them)", async () => {
  const generated = JSON.parse(await readFile(new URL('../../../go/project_rules.json', import.meta.url), 'utf8'));
  expect(generated).toEqual(projectFileRules());
});

it("core's verdicts say what the fixture says", () => {
  for (const p of fixture.paths) {
    expect(isProjectFilePath(p.path.split('/'), 'view'), `view ${p.path}`).toBe(p.view);
    expect(isProjectFilePath(p.path.split('/'), 'share'), `share ${p.path}`).toBe(p.share);
  }
  for (const f of fixture.folders) expect(isNestedProjectFolder(f.name, f.entries), f.name).toBe(f.nested);
});
