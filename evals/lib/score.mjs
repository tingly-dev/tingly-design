// Scores what an agent left behind, as a person would: through Tingly Design's own command line, never by
// reading its source. `td(args)` runs the command line against the projects folder and returns { code, out }.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';

const TEXT = /\.(html|md|json|css|txt)$/i;

async function walk(dir, skip = (name) => name === 'renders' || name.startsWith('.')) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (skip(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p, skip)));
    else out.push(p);
  }
  return out;
}

/** Which of the words are missing from the project's text files (case-insensitive). */
export async function missingWords(dir, words) {
  const text = (await Promise.all((await walk(dir)).filter((f) => TEXT.test(f)).map((f) => readFile(f, 'utf8').catch(() => '')))).join('\n').toLowerCase();
  return words.filter((w) => !text.includes(w.toLowerCase()));
}

/** Which of the words are present in the project's text files (case-insensitive). */
export async function presentWords(dir, words) {
  const text = (await Promise.all((await walk(dir)).filter((f) => TEXT.test(f)).map((f) => readFile(f, 'utf8').catch(() => '')))).join('\n').toLowerCase();
  return words.filter((w) => text.includes(w.toLowerCase()));
}

/** The pictures the task asked to export: files under renders/ (not renders/check) newer than `since`. */
export async function exportedFiles(dir, ext, since) {
  const all = await walk(join(dir, 'renders'), (name) => name === 'check');
  const out = [];
  for (const f of all.filter((x) => x.toLowerCase().endsWith(`.${ext}`))) {
    const s = await stat(f).catch(() => null);
    if (s && s.size > 0 && s.mtimeMs >= since) out.push(f);
  }
  return out;
}

/** The outline's items counted by type. */
export function countItems(outline) {
  const n = {};
  for (const i of outline?.items ?? []) n[i.type] = (n[i.type] ?? 0) + 1;
  return n;
}

/** The project files a run changed, relative to the project, leaving out renders and the editor's dot files. */
export async function changedFiles(dir, since) {
  const out = [];
  for (const f of await walk(dir, (name) => name === 'renders' || name === '.history' || name.startsWith('.'))) {
    const s = await stat(f).catch(() => null);
    if (s && s.mtimeMs >= since) out.push(relative(dir, f));
  }
  return out.sort();
}

/** The newest turn the server kept for the project, or null. */
async function lastTurn(dir) {
  const text = await readFile(join(dir, '.transcript.jsonl'), 'utf8').catch(() => '');
  const byId = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const t = JSON.parse(line);
      if (t && typeof t.id === 'string') byId.set(t.id, t);
    } catch {
      // a half-written line
    }
  }
  return [...byId.values()].at(-1) ?? null;
}

/**
 * A motion task's timing, read from `tingly-design motion outline --json` (the same model the player runs):
 * `entrances` name an element whose entrance must match a pattern (`"bouncy|spring\\("`), `stagger` a list of
 * elements that must enter in that order with gaps of at least `minGap` and at most `maxGap` ms, all alike
 * within `tolerance` ms. Each rule is one check.
 */
export function motionChecks(spec, outline) {
  const out = [];
  const find = (scene, element) => {
    const s = outline?.scenes?.find((x) => x.id === scene);
    return s?.elements?.find((e) => e.id === String(element).replace(/^#/, '') || String(e.index) === String(element));
  };
  for (const rule of spec?.entrances ?? []) {
    const el = find(rule.scene, rule.element);
    const ok = !!el?.in && new RegExp(rule.easing).test(el.in);
    out.push({ name: `${rule.scene} #${rule.element} enters as asked`, ok, detail: el?.in ?? 'no entrance' });
  }
  for (const rule of spec?.stagger ?? []) {
    const starts = rule.elements.map((e) => find(rule.scene, e)?.from);
    const gaps = starts.slice(1).map((v, i) => (v ?? NaN) - (starts[i] ?? NaN));
    const tol = rule.tolerance ?? 20;
    const ok = gaps.length > 0 && gaps.every((g) => g >= (rule.minGap ?? 1) && g <= (rule.maxGap ?? Infinity) && Math.abs(g - gaps[0]) <= tol);
    out.push({ name: `${rule.scene} ${rule.elements.join(', ')} staggered`, ok, detail: `starts ${starts.join(', ')} ms` });
  }
  return out;
}

const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * The checks of one run. `task.expect` (counts of items by type), `task.mustContain` (words the work must
 * hold) and `task.export` ({ as }) say what the brief asked for. A run passes when the project exists, has
 * no errors, draws without errors, holds what was asked for and exported what was asked for; warnings are
 * counted and listed, not failed.
 */
export async function score(task, { dir, td, since }) {
  const r = { project: task.project, checks: [], warnings: [], pass: false, final: null };
  const add = (name, ok, detail = '') => r.checks.push({ name, ok, detail });

  const listed = await td(['list', dir, '--json']);
  const outline = listed.code === 0 ? json(listed.out) : null;
  add('project exists', !!outline, outline ? '' : listed.out.trim().slice(0, 200));
  if (!outline) return finish(r);

  for (const [type, want] of Object.entries(task.expect ?? {})) {
    const have = countItems(outline)[type] ?? 0;
    add(`${type} count`, typeof want === 'number' ? have === want : have >= want.min, `${have}`);
  }

  if (task.motion) {
    const timed = await td(['motion', 'outline', dir, '--json']);
    for (const c of motionChecks(task.motion, timed.code === 0 ? json(timed.out) : null)) add(c.name, c.ok, c.detail);
  }

  const missing = await missingWords(dir, task.mustContain ?? []);
  add('holds what the brief named', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : '');
  if (task.mustNotContain) {
    const held = await presentWords(dir, task.mustNotContain);
    add('leaves out what the brief excluded', held.length === 0, held.join(', '));
  }

  // what the run touched: only the named files, none of the named ones, or nothing at all
  const touched = await changedFiles(dir, since);
  if (task.onlyFiles) {
    const stray = touched.filter((f) => !task.onlyFiles.includes(f));
    add('changed only the files the brief named', stray.length === 0, stray.join(', '));
  }
  if (task.unchanged) {
    const hit = task.unchanged.filter((f) => touched.includes(f));
    add('left the named files alone', hit.length === 0, hit.join(', '));
  }
  if (task.noChanges) add('changed no file', touched.length === 0, touched.join(', '));

  // the delegated run's own answer: did it check what it drew?
  if (task.verification || task.toolErrors) {
    const turn = await lastTurn(dir);
    if (task.verification) {
      const state = turn?.verification?.state ?? null;
      add('verification', state === task.verification, `${state ?? 'none'}${turn?.verification?.reason ? `: ${turn.verification.reason}` : ''}`);
    }
    if (task.toolErrors) {
      const failed = (turn?.steps ?? []).filter((e) => e.toolError);
      add('a failed tool call is recorded', failed.length > 0, failed.map((e) => `${e.toolError.tool}: ${e.toolError.message}`).join('; ').slice(0, 200));
    }
  }

  const looked = await td(['check', dir, '--snapshots', '--json']);
  const result = json(looked.out);
  const problems = result?.problems ?? [];
  add('check finds no errors', problems.every((p) => p.level !== 'error'), problems.filter((p) => p.level === 'error').map((p) => `${p.file} ${p.code}`).join('; '));
  r.warnings = problems.filter((p) => p.level === 'warning').map((p) => ({ file: p.file, code: p.code, rule: p.rule }));
  r.pictures = result?.snapshots ?? [];
  add('drawn', (result?.snapshots?.length ?? 0) > 0, `${result?.snapshots?.length ?? 0} pictures`);

  if (task.export) {
    const files = await exportedFiles(dir, task.export.as, since);
    add(`exported ${task.export.as}`, files.length > 0, files.length ? files.map((f) => f.split('/').pop()).join(', ') : 'nothing new under renders/');
    r.finals = files.sort();
    r.final = r.finals[0] ?? null;
  }
  r.finals ??= r.pictures ?? [];
  r.final ??= r.pictures?.[0] ?? null;
  return finish(r);

  function finish(x) {
    x.pass = x.checks.every((c) => c.ok);
    return x;
  }
}
