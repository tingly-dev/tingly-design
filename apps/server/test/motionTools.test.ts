import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The motion authoring tools (`.design/motion-stack.md` §7) through their three doors: the MCP tools
 * (`handleMcp`, as `/mcp` and `tingly-design mcp` answer), the editor's route, and the command line
 * as a person or an agent types it. The ops themselves are pinned source in → source out in core's
 * `motionEdit.test.ts`; here it is the wiring: arguments, files written, the change log, the refusal
 * while Claude Code runs, and errors in the caller's language.
 */

const REPO = resolve(__dirname, '../../..');
const SAMPLE = join(REPO, 'projects', 'tingly-design-harness-motion');
const run = promisify(execFile);
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

let root: string;
let projects: string;
type Mcp = typeof import('../src/mcp');
let mcp: Mcp;

async function tool(name: string, args: Record<string, unknown>, lang: 'en' | 'zh' = 'en') {
  const r = await mcp.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, lang, false);
  const result = r!.result as { content: { type: string; text: string }[]; isError?: boolean };
  return { error: !!result.isError, text: result.content[0].text, json: () => JSON.parse(result.content[0].text) };
}

async function fresh(name: string): Promise<string> {
  const dir = join(projects, name);
  await rm(dir, { recursive: true, force: true });
  await cp(SAMPLE, dir, { recursive: true });
  return dir;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dc-motion-tools-'));
  projects = join(root, 'projects');
  await mkdir(projects, { recursive: true });
  process.env.DC_PROJECTS = projects;
  process.env.DC_CONFIG = join(root, 'config.json');
  process.env.DC_LOG_LEVEL = 'silent';
  await writeFile(process.env.DC_CONFIG, JSON.stringify({ version: 1 }) + '\n');
  mcp = await import('../src/mcp');
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('MCP motion tools', () => {
  it('lists the three tools, the edit one with every op', async () => {
    const r = await mcp.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'en', false);
    const tools = (r!.result as { tools: { name: string; description: string; annotations?: { readOnlyHint?: boolean } }[] }).tools;
    const byName = Object.fromEntries(tools.map((x) => [x.name, x]));
    expect(byName.motion_outline.annotations?.readOnlyHint).toBe(true);
    expect(byName.motion_sample.annotations?.readOnlyHint).toBe(true);
    expect(byName.motion_edit.annotations).toBeUndefined();
    for (const op of ['setEntrance', 'setExit', 'setKeys', 'retime', 'stagger', 'setEasing', 'setTransition', 'setSceneDuration']) expect(byName.motion_edit.description).toContain(op);
  });

  it('outlines and samples a piece by name', async () => {
    await fresh('m1');
    const o = (await tool('motion_outline', { project: 'm1' })).json();
    expect(o).toMatchObject({ name: 'm1', format: 'wide', size: [1280, 720], duration: 2000 });
    expect(o.scenes.map((s: { id: string }) => s.id)).toEqual(['one', 'two']);
    expect(o.scenes[0].elements[1]).toMatchObject({ index: 1, tag: 'h1', text: 'Harness', in: 'rise 400ms @0s' });
    const s = (await tool('motion_sample', { project: 'm1', at: [0, '0.9s'], only: [1] })).json();
    expect(s.frames[0].scenes[0].elements).toEqual([{ index: 1, visible: false, opacity: 0, y: 48 }]);
    expect(s.frames[1].scenes[0].elements).toEqual([{ index: 1, visible: true }]);
    expect((await tool('motion_sample', { project: 'm1', at: ['soon'] })).text).toBe('“soon” is not a time: write 1200 (milliseconds), 1.2s or 500ms');
    expect((await tool('motion_outline', { project: 'm1', format: 'square' })).error).toBe(true);
  });

  it('edits: a dry run writes nothing, a real one writes the file and the change log', async () => {
    const dir = await fresh('m2');
    const before = await readFile(join(dir, 'scenes/one.html'), 'utf8');
    const ops = [
      { op: 'setEntrance', scene: 'one', target: 1, easing: 'snappy' },
      { op: 'stagger', scene: 'two', targets: [1, 2], each: 200, start: 100, explicit: true },
    ];
    const dry = (await tool('motion_edit', { project: 'm2', ops, dryRun: true })).json();
    expect(dry).toMatchObject({ dry: true, files: ['scenes/one.html', 'scenes/two.html'] });
    expect(await readFile(join(dir, 'scenes/one.html'), 'utf8')).toBe(before);
    const done = (await tool('motion_edit', { project: 'm2', ops })).json();
    expect(done.changes.map((c: { scene: string; attr: string; after: string }) => [c.scene, c.attr, c.after])).toEqual([
      ['one', 'data-in', 'rise 400ms @0s snappy'],
      ['two', 'data-in', 'rise 400ms @100ms'],
    ]);
    // the second card already entered at 0.3 s, which the stagger asks for again: it is left as written
    expect(await readFile(join(dir, 'scenes/two.html'), 'utf8')).toContain('data-in="pop 300ms @0.3s"');
    expect(await readFile(join(dir, 'scenes/one.html'), 'utf8')).toBe(before.replace('data-in="rise 400ms @0s"', 'data-in="rise 400ms @0s snappy"'));
    const journal = (await readFile(join(dir, '.journal.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(journal.map((e) => [e.actor, e.file])).toEqual([
      ['external', 'scenes/one.html'],
      ['external', 'scenes/two.html'],
    ]);
    expect(journal[0].summary).toBe('motion edit: <h1> 1 data-in → rise 400ms @0s snappy');
  });

  it('says what is wrong with an op in the caller’s language, and writes nothing', async () => {
    const dir = await fresh('m3');
    const before = await readFile(join(dir, 'scenes/one.html'), 'utf8');
    const ops = [{ op: 'setEntrance', scene: 'one', target: 1, easing: 'snappy' }, { op: 'setEntrance', scene: 'one', target: 'title', preset: 'fade' }];
    const en = await tool('motion_edit', { project: 'm3', ops });
    expect(en).toMatchObject({ error: true, text: 'Edit 2: Scene one has no element “title” (give its id, or its index from motion outline).' });
    const zh = await tool('motion_edit', { project: 'm3', ops: [{ op: 'warp', scene: 'one' }] }, 'zh');
    expect(zh.text).toMatch(/^第 1 个改动：“warp”不是一种改动。/);
    expect(await readFile(join(dir, 'scenes/one.html'), 'utf8')).toBe(before);
  });

  it('writes a typing caret, and words a caret on another preset in both languages', async () => {
    const dir = await fresh('m5');
    const done = (await tool('motion_edit', { project: 'm5', ops: [{ op: 'setEntrance', scene: 'one', target: 1, preset: 'type', caret: true }] })).json();
    expect(done.changes.map((c: { attr: string; after: string }) => [c.attr, c.after])).toEqual([['data-in', 'type caret 400ms @0s']]);
    expect(await readFile(join(dir, 'scenes/one.html'), 'utf8')).toContain('data-in="type caret 400ms @0s"');
    const bad = [{ op: 'setEntrance', scene: 'one', target: 1, preset: 'fade', caret: true }];
    expect((await tool('motion_edit', { project: 'm5', ops: bad })).text).toBe('Edit 1: A caret goes with type (an entrance) or erase (an exit), not with fade.');
    expect((await tool('motion_edit', { project: 'm5', ops: bad }, 'zh')).text).toMatch(/^第 1 个改动：光标只能配 type/);
  });

  it('refuses to edit while Claude Code works on the project, and refuses other kinds', async () => {
    await fresh('m4');
    const { activeDelegates } = await import('../src/delegate');
    activeDelegates.set('m4', 1);
    try {
      expect((await tool('motion_edit', { project: 'm4', ops: [{ op: 'setSceneDuration', scene: 'one', duration: 2000 }] })).text).toBe(
        'Claude Code is working on this project. Wait for its run to finish before editing the timing with motion edit.',
      );
    } finally {
      activeDelegates.delete('m4');
    }
    await mkdir(join(projects, 'deck'), { recursive: true });
    await writeFile(join(projects, 'deck', 'deck.json'), JSON.stringify({ v: 1, title: 'D', order: [] }));
    expect((await tool('motion_outline', { project: 'deck' })).text).toMatch(/^deck is a .*; motion commands work on motion pieces\.$/);
  });
});

describe('the editor route', () => {
  it('POST /api/projects/:p/motion/edit writes and answers errors with a 400', async () => {
    const dir = await fresh('m5');
    const { app } = await import('../src/app');
    const post = (body: unknown) => app.request('/api/projects/m5/motion/edit', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dc-lang': 'en' }, body: JSON.stringify(body) });
    const ok = await post({ ops: [{ op: 'setTransition', scene: 'one', kind: 'push', duration: 250 }] });
    expect(ok.status).toBe(200);
    expect((await ok.json()).changes[0]).toMatchObject({ attr: 'data-transition', before: null, after: 'push 250ms' });
    expect(await readFile(join(dir, 'scenes/one.html'), 'utf8')).toContain('data-transition="push 250ms"');
    const bad = await post({ ops: [{ op: 'setSceneDuration', scene: 'one', duration: 10 }] });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ code: 'badSceneDuration', op: 0, error: 'Edit 1: A scene lasts between 500ms and 600s (got 10ms).' });
  });
});

describe('the command line', () => {
  const cli = async (...args: string[]) => {
    try {
      // `--import`, not the `tsx` command: that one listens on a socket under TMPDIR, whose path has a hard limit
      const r = await run(process.execPath, ['--import', TSX, join(REPO, 'apps/server/src/cli.ts'), '--projects', projects, ...args], { cwd: root, env: { ...process.env, LANG: 'en_US.UTF-8' } });
      return { code: 0, out: r.stdout, err: r.stderr };
    } catch (e) {
      const x = e as { code: number; stdout: string; stderr: string };
      return { code: x.code, out: x.stdout, err: x.stderr };
    }
  };

  it('motion outline, sample and edit from a terminal', { timeout: 60_000 }, async () => {
    const dir = await fresh('m6');
    const outline = await cli('motion', 'outline', dir, '--json');
    expect(outline.code).toBe(0);
    expect(JSON.parse(outline.out).scenes[1]).toMatchObject({ id: 'two', start: 1000, duration: 1000 });
    const sample = await cli('motion', dir, 'sample', '--at', '0', '--only', '1', '--json');
    expect(JSON.parse(sample.out).frames[0].scenes[0].elements[0]).toMatchObject({ index: 1, visible: false });
    await writeFile(join(root, 'ops.json'), JSON.stringify([{ op: 'retime', scene: 'two', scale: 2 }]));
    const edit = await cli('motion', 'edit', dir, '--ops', join(root, 'ops.json'));
    expect(edit.code).toBe(0);
    expect(edit.out).toContain('change(s) in 1 file(s).');
    expect(await readFile(join(dir, 'scenes/two.html'), 'utf8')).toContain('data-duration="2s"');
    const bad = await cli('motion', 'edit', dir, '--ops', '[{"op":"setExit","scene":"two","target":1,"duration":200}]');
    expect(bad).toMatchObject({ code: 1, err: 'Edit 1: <h1> 1 has no exit yet: give a “preset”.\n' });
    expect((await cli('motion', dir)).code).toBe(2);
  });
});
