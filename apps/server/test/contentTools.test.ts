import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The content table's tools (`.design/content-i18n.md` §12.5) through their three doors: the MCP
 * tools, the editor's route and the command line. The table and its writes are pinned in core's
 * `content.test.ts`; here it is the wiring: arguments, the file written, the change log, the refusal
 * while Claude Code runs, and errors in the caller's language.
 */

const REPO = resolve(__dirname, '../../..');
const run = promisify(execFile);
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

let root: string;
let projects: string;
let mcp: typeof import('../src/mcp');

const BOARD = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Card</title></head><body><x-dc>
<div style="width:400px;height:300px;color:{{accent}}"><h2>{{heading}}</h2><p>{{subtitel}}</p></div>
</x-dc><script type="text/x-dc" data-dc-script data-props='{"accent":{"editor":"color","default":"#2f6fed"},"heading":{"default":"Hello"},"spare":{"default":"x"},"$preview":{"width":400,"height":300}}'>
class Component extends DCLogic { renderVals() { return { ...this.props }; } }
</script></body></html>
`;

async function canvas(name: string): Promise<string> {
  const dir = join(projects, name);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'canvas.json'), JSON.stringify({ title: 'C', order: ['Card.dc.html'], boards: { 'Card.dc.html': { x: 0, y: 0, w: 400, h: 300, title: 'Card' } }, notes: {} }));
  await writeFile(join(dir, 'Card.dc.html'), BOARD);
  return dir;
}

async function tool(name: string, args: Record<string, unknown>, lang: 'en' | 'zh' = 'en') {
  const r = await mcp.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, lang, false);
  const result = r!.result as { content: { type: string; text: string }[]; isError?: boolean };
  return { error: !!result.isError, text: result.content[0].text, json: () => JSON.parse(result.content[0].text) };
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dc-content-tools-'));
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

describe('MCP content tools', () => {
  it('lists the values with their uses and problems, and only the problems in check', async () => {
    await canvas('c1');
    const r = await mcp.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'en', false);
    const names = (r!.result as { tools: { name: string }[] }).tools.map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(['content_list', 'content_check', 'content_set']));
    const list = (await tool('content_list', { project: 'c1' })).json();
    expect(list.rows.map((x: { id: string }) => x.id)).toEqual(['prop:Card.dc.html#accent', 'prop:Card.dc.html#heading', 'prop:Card.dc.html#spare', 'prop:Card.dc.html#subtitel']);
    expect(list.rows[0]).toMatchObject({ editor: 'color', value: '#2f6fed', title: 'Card', uses: [{ file: 'Card.dc.html', how: 'hole', element: 0 }], problems: [] });
    const check = (await tool('content_check', { project: 'c1' }, 'zh')).json();
    expect(check.rows.map((x: { name: string; problems: { code: string }[] }) => [x.name, x.problems[0].code])).toEqual([
      ['spare', 'unused'],
      ['subtitel', 'missing'],
    ]);
    expect(check.rows[1].problems[0].message).toMatch(/^缺失/);
  });

  it('sets, declares and removes a value in the file, with a change log entry', async () => {
    const dir = await canvas('c2');
    expect((await tool('content_set', { project: 'c2', id: 'prop:Card.dc.html#accent', value: '#ff0000', dryRun: true })).json()).toMatchObject({ dry: true, file: 'Card.dc.html' });
    expect(await readFile(join(dir, 'Card.dc.html'), 'utf8')).toBe(BOARD);
    await tool('content_set', { project: 'c2', id: 'prop:Card.dc.html#accent', value: '#ff0000' });
    await tool('content_set', { project: 'c2', id: 'prop:Card.dc.html#subtitel', value: 'Sub' });
    await tool('content_set', { project: 'c2', id: 'prop:Card.dc.html#spare', remove: true });
    const after = await readFile(join(dir, 'Card.dc.html'), 'utf8');
    expect(after).toContain('"accent":{"editor":"color","default":"#ff0000"}');
    expect(after).toContain('"subtitel":{"default":"Sub"}');
    expect(after).not.toContain('"spare"');
    expect((await tool('content_check', { project: 'c2' })).json().problems).toBe(0);
    const journal = (await readFile(join(dir, '.journal.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(journal.map((e) => [e.actor, e.summary])).toEqual([
      ['external', 'content set: tweak accent → "#ff0000"'],
      ['external', 'content set: declare subtitel = "Sub"'],
      ['external', 'content set: remove spare'],
    ]);
  });

  it('refuses a value that does not fit, an unknown row, and a write while Claude Code works', async () => {
    await canvas('c3');
    expect((await tool('content_set', { project: 'c3', id: 'prop:Card.dc.html#accent', value: 3 })).text).toBe('That value does not fit prop:Card.dc.html#accent.');
    expect((await tool('content_set', { project: 'c3', id: 'prop:Card.dc.html#nope', value: 'x' }, 'zh')).text).toBe('这个值已经不在了：文件变了。');
    const { activeDelegates } = await import('../src/delegate');
    activeDelegates.set('c3', 1);
    try {
      expect((await tool('content_set', { project: 'c3', id: 'prop:Card.dc.html#accent', value: '#000000' })).text).toBe(
        'Claude Code is working on this project. Wait for its run to finish before setting values with content set.',
      );
    } finally {
      activeDelegates.delete('c3');
    }
  });
});

describe('content.json, on demand', () => {
  it('a single-language project never gets one: list, check and set leave it out', async () => {
    const dir = await canvas('c6');
    await tool('content_list', { project: 'c6' });
    await tool('content_check', { project: 'c6' });
    await tool('content_set', { project: 'c6', id: 'prop:Card.dc.html#heading', value: 'Hi' });
    await expect(readFile(join(dir, 'content.json'), 'utf8')).rejects.toThrow();
    expect(await readFile(join(dir, 'Card.dc.html'), 'utf8')).not.toContain('data-t');
  });

  it('adopt moves copy and values into content.json; set and rename then work on keys', async () => {
    const dir = await canvas('c7');
    const adopted = (await tool('content_adopt', { project: 'c7' })).json();
    expect(adopted.files.sort()).toEqual(['Card.dc.html', 'content.json']);
    const content = JSON.parse(await readFile(join(dir, 'content.json'), 'utf8'));
    expect(content.source).toBe('en');
    expect(content.keys['card.accent']).toEqual({ value: '#2f6fed' });
    expect(content.keys['card.heading']).toEqual({ en: 'Hello' });
    const ids = (await tool('content_list', { project: 'c7' })).json().rows.map((r: { id: string }) => r.id);
    expect(ids).toContain('key:card.accent');
    await tool('content_set', { project: 'c7', id: 'key:card.heading', value: 'Bonjour' });
    expect(JSON.parse(await readFile(join(dir, 'content.json'), 'utf8')).keys['card.heading']).toEqual({ en: 'Bonjour' });
    const renamed = (await tool('content_rename', { project: 'c7', from: 'card.accent', to: 'brand.accent' })).json();
    expect(renamed.files.sort()).toEqual(['Card.dc.html', 'content.json']);
    expect(await readFile(join(dir, 'Card.dc.html'), 'utf8')).toContain('"key":"brand.accent"');
    expect((await tool('content_rename', { project: 'c7', from: 'nope', to: 'x.y' })).text).toBe('There is no key nope in content.json.');
    const journal = (await readFile(join(dir, '.journal.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(journal.map((e) => e.summary)).toEqual([
      'content adopt: adopt 3 keys',
      'content adopt: adopt 3 keys',
      'content set: card.heading → "Bonjour"',
      'content rename: rename card.accent → brand.accent',
      'content rename: rename card.accent → brand.accent',
    ]);
  });
});

describe('the editor route', () => {
  it('POST /api/projects/:p/content/set writes and answers errors with a 400', async () => {
    const dir = await canvas('c4');
    const { app } = await import('../src/app');
    const post = (body: unknown) => app.request('/api/projects/c4/content/set', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dc-lang': 'en' }, body: JSON.stringify(body) });
    const ok = await post({ id: 'prop:Card.dc.html#heading', value: 'Hi' });
    expect(ok.status).toBe(200);
    expect(await readFile(join(dir, 'Card.dc.html'), 'utf8')).toContain('"heading":{"default":"Hi"}');
    const bad = await post({ id: 'prop:Card.dc.html#heading', value: 4 });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ code: 'badValue', error: 'That value does not fit prop:Card.dc.html#heading.' });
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

  it('content list, check and set from a terminal', { timeout: 60_000 }, async () => {
    const dir = await canvas('c5');
    const list = await cli('content', 'list', dir, '--json');
    expect(list.code).toBe(0);
    expect(JSON.parse(list.out).rows).toHaveLength(4);
    const check = await cli('content', 'check', dir);
    expect(check.code).toBe(1);
    expect(check.out).toContain('missing: Missing: a hole draws subtitel');
    const set = await cli('content', 'set', dir, '--id', 'prop:Card.dc.html#subtitel', '--value', 'Below');
    expect(set.code).toBe(0);
    expect(set.out.trim()).toBe('prop:Card.dc.html#subtitel: declare subtitel = "Below"');
    const json = await cli('content', 'set', dir, '--id', 'prop:Card.dc.html#accent', '--value', '"#000000"');
    expect(json.code).toBe(0);
    expect(await readFile(join(dir, 'Card.dc.html'), 'utf8')).toContain('"default":"#000000"');
    // only an unused value is left: a warning, not a failure
    expect((await cli('content', 'check', dir)).code).toBe(0);
    expect((await cli('content', dir)).code).toBe(2);
    const adopt = await cli('content', 'adopt', dir, '--json');
    expect(adopt.code).toBe(0);
    expect(JSON.parse(adopt.out).files).toContain('content.json');
    const rename = await cli('content', 'rename', dir, '--from', 'card.heading', '--to', 'card.headline');
    expect(rename.code).toBe(0);
    expect(rename.out.split('\n')[0]).toBe('rename card.heading → card.headline');
  });
});
