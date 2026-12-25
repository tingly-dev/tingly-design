import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { effectUpdates, listEffects, saveEffect, useEffect } from '../src/effects';

const board = `<title>Ring</title><meta name="keywords" content="ring"><x-dc><div></div></x-dc><script data-props='{"c":{"editor":"color","default":"#fff"},"$time":{"loop":"4s"}}'></script>`;
let mine: string;
let proj: string;
let other: string;
beforeEach(async () => {
  mine = await mkdtemp(join(tmpdir(), 'fx-mine-'));
  proj = await mkdtemp(join(tmpdir(), 'fx-proj-'));
  other = await mkdtemp(join(tmpdir(), 'fx-other-'));
  process.env.DC_EFFECTS_DIR = mine;
  await mkdir(join(proj, 'effects'));
  await writeFile(join(proj, 'effects/ring.dc.html'), board);
  await writeFile(join(proj, 'effects/bad.dc.html'), board + '<script>setInterval(f,1)</script>');
});
afterEach(() => void delete process.env.DC_EFFECTS_DIR);

describe('effects folders', () => {
  it('saves to my effects only when asked, bumps the version, and refuses a clock-reading board', async () => {
    expect(await listEffects(proj, { scope: 'mine' })).toEqual([]);
    expect(await saveEffect(proj, 'bad', 'p')).toMatchObject({ ok: false, reason: 'problems' });
    expect(await saveEffect(proj, 'ghost', 'p')).toMatchObject({ ok: false, reason: 'missing' });
    expect(await saveEffect(proj, 'ring', 'p')).toMatchObject({ ok: true, version: 1 });
    expect(await saveEffect(proj, 'ring', 'p')).toMatchObject({ ok: true, version: 2 });
    const l = (await listEffects(proj, { query: 'ring' })).filter((e) => e.name === 'ring');
    expect(l.map((e) => `${e.scope}:${e.name}`)).toEqual(['project:ring', 'mine:ring']);
    expect(l[1]).toMatchObject({ version: 2, source: 'p', tags: ['ring'] });
  });
  it('uses one in another project with its source and version, and says when it is behind', async () => {
    await saveEffect(proj, 'ring', 'p');
    expect(await useEffect(other, 'ring')).toMatchObject({ ok: true, version: 1 });
    expect(await readFile(join(other, 'effects/ring.dc.html'), 'utf8')).toBe(board);
    expect(await effectUpdates(other)).toEqual([]);
    await saveEffect(proj, 'ring', 'p');
    expect(await effectUpdates(other)).toEqual([{ name: 'ring', have: 1, latest: 2 }]);
    expect(await useEffect(other, 'nothing')).toMatchObject({ ok: false, reason: 'missing' });
  });
});
