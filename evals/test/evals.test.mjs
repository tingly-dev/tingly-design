import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { measure, measureTurns, parseLines, purity } from '../lib/transcript.mjs';
import { changedFiles, countItems, exportedFiles, missingWords, presentWords, score } from '../lib/score.mjs';
import { parseCli } from '../lib/drivers.mjs';

const fixture = (name) => readFile(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');

test('an MCP run: tools, rounds, pictures, cost', async () => {
  const m = measure(parseLines(await fixture('mcp-run.jsonl')));
  assert.equal(m.toolCalls, 5);
  assert.equal(m.mcpCalls, 4);
  assert.equal(m.checkRounds, 1);
  assert.equal(m.lookRounds, 1);
  assert.equal(m.exports, 1);
  assert.equal(m.picturesViewed, 1);
  assert.equal(m.errors, 1);
  assert.equal(m.turns, 5);
  assert.equal(m.costUsd, 0.42);
  assert.equal(m.inputTokens, 2010);
  assert.equal(m.cacheReadTokens, 30000);
  assert.equal(m.byTool.Write, 1);
  assert.equal(purity(m, 'mcp'), 'pure');
  assert.equal(purity(m, 'skill'), 'used-mcp');
});

test('a command-line run: shell commands count as rounds, a picture read counts, a torn line is skipped', async () => {
  const m = measure(parseLines(await fixture('skill-run.jsonl')));
  assert.equal(m.shellCalls, 3);
  assert.equal(m.checkRounds, 0);
  assert.equal(m.lookRounds, 1);
  assert.equal(m.exports, 1);
  assert.equal(m.picturesViewed, 1);
  assert.equal(m.skillReads, 1);
  assert.equal(m.mcpCalls, 0);
  assert.equal(purity(m, 'skill'), 'pure');
  assert.equal(purity(m, 'mcp'), 'used-cli');
});

test('parseCli splits a command line into the command and its arguments', () => {
  assert.deepEqual(parseCli('node dist/tingly-design/cli.mjs'), { cmd: 'node', args: ['dist/tingly-design/cli.mjs'], text: 'node dist/tingly-design/cli.mjs' });
});

test('a delegated turn: steps, checks, pictures, errors and the server\'s verification', () => {
  const turns = [
    {
      id: 'a',
      agent: 'claude',
      prompt: 'x',
      source: 'editor',
      state: 'done',
      startedAt: 1000,
      endedAt: 4000,
      steps: [
        { step: { kind: 'run', op: 'run', target: 'node tingly-design.mjs check "/p" --json --snapshots' }, at: 1 },
        { step: { kind: 'read', op: 'read', target: 'renders/look/Main.png' }, at: 2 },
        { step: { kind: 'read', op: 'readSkill' }, at: 3 },
        { toolError: { tool: 'Bash', message: 'no Chrome' }, at: 4 },
      ],
      files: [],
      answer: 'Done.',
      verification: { state: 'failed', errors: 0, warnings: 1, pictures: 1, reason: 'no Chrome' },
    },
  ];
  const m = measureTurns(turns);
  assert.equal(m.turns, 1);
  assert.equal(m.toolCalls, 3);
  assert.equal(m.shellCalls, 1);
  assert.equal(m.lookRounds, 1);
  assert.equal(m.picturesViewed, 1);
  assert.equal(m.skillReads, 1);
  assert.equal(m.errors, 1);
  assert.equal(m.verification, 'failed');
  assert.equal(m.verifyWarnings, 1);
  assert.equal(m.durationMs, 3000);
  assert.equal(m.ok, true);
  assert.equal(purity(m, 'delegate'), 'pure');
});

test('scoring reads the project through the command line and the files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evals-'));
  await mkdir(join(dir, 'renders', 'check'), { recursive: true });
  await writeFile(join(dir, 'Main.dc.html'), '<h1>Steep</h1><p>Sampler Monthly</p>');
  await writeFile(join(dir, 'renders', 'Main.png'), 'x');
  await writeFile(join(dir, 'renders', 'check', 'Main.png'), 'x');
  assert.deepEqual(await missingWords(dir, ['steep', 'Sampler', 'Connoisseur']), ['Connoisseur']);
  assert.deepEqual(await presentWords(dir, ['steep', 'Nowhere']), ['steep']);
  assert.equal((await exportedFiles(dir, 'png', 0)).length, 1);
  assert.equal((await exportedFiles(dir, 'png', Date.now() + 60_000)).length, 0);
  assert.deepEqual(countItems({ items: [{ type: 'board' }, { type: 'board' }, { type: 'note' }] }), { board: 2, note: 1 });

  const task = { project: 'steep', expect: { board: 1 }, mustContain: ['Steep'], export: { as: 'png' } };
  const outline = JSON.stringify({ items: [{ type: 'board' }] });
  const check = JSON.stringify({ problems: [{ level: 'warning', file: 'Main.dc.html', code: 'layout', rule: 'gap' }], snapshots: [join(dir, 'renders', 'check', 'Main.png')] });
  const td = async (args) => (args[0] === 'list' ? { code: 0, out: outline } : { code: 0, out: check });
  const r = await score(task, { dir, td, since: 0 });
  assert.equal(r.pass, true);
  assert.equal(r.warnings.length, 1);
  assert.ok(r.final.endsWith('Main.png'));

  const bad = await score({ ...task, mustContain: ['Nowhere'] }, { dir, td, since: 0 });
  assert.equal(bad.pass, false);
  const errors = await score(task, { dir, td: async (a) => (a[0] === 'list' ? { code: 0, out: outline } : { code: 1, out: JSON.stringify({ problems: [{ level: 'error', file: 'canvas.json', code: 'canvas' }], snapshots: [] }) }), since: 0 });
  assert.equal(errors.pass, false);

  // what a run touched and whether it checked itself
  const turn = { id: 't1', agent: 'claude', prompt: 'x', source: 'editor', state: 'done', startedAt: 0, endedAt: 1000, steps: [], files: [], verification: { state: 'verified', errors: 0, warnings: 1, pictures: 1 } };
  await writeFile(join(dir, '.transcript.jsonl'), JSON.stringify(turn) + '\n');
  assert.deepEqual(await changedFiles(dir, 0), ['Main.dc.html']);
  const scoped = await score({ ...task, onlyFiles: ['Main.dc.html'], verification: 'verified' }, { dir, td, since: 0 });
  assert.equal(scoped.pass, true, JSON.stringify(scoped.checks));
  const stray = await score({ ...task, onlyFiles: ['Other.dc.html'] }, { dir, td, since: 0 });
  assert.equal(stray.pass, false);
  const untouched = await score({ ...task, noChanges: true }, { dir, td, since: 0 });
  assert.equal(untouched.pass, false);
});

test('motion checks read the outline: an entrance by pattern, a stagger by its gaps', async () => {
  const { motionChecks } = await import('../lib/score.mjs');
  const outline = {
    scenes: [
      { id: 'intro', elements: [{ index: 1, id: 'title', from: 300, in: 'rise 600ms @300ms bouncy' }] },
      { id: 'cards', elements: [{ index: 1, id: 'a', from: 400 }, { index: 2, id: 'b', from: 520 }, { index: 3, id: 'c', from: 640 }] },
    ],
  };
  const spec = { entrances: [{ scene: 'intro', element: 'title', easing: 'bouncy|spring\\(' }], stagger: [{ scene: 'cards', elements: ['a', 'b', 'c'], minGap: 80, maxGap: 200 }] };
  assert.deepEqual(motionChecks(spec, outline).map((c) => c.ok), [true, true]);
  outline.scenes[1].elements[2].from = 520;
  outline.scenes[0].elements[0].in = 'fade';
  assert.deepEqual(motionChecks(spec, outline).map((c) => c.ok), [false, false]);
  assert.deepEqual(motionChecks(spec, null).map((c) => c.ok), [false, false]);
});
