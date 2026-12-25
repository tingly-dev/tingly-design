import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAgentWorkspace } from '../src/agentWorkspace';

/**
 * A delegated run works in a folder of its own (.design/agent-tools.md): the scripts it may run and a
 * launcher that forwards only `check` / `export` to this build's command line. This runs the real
 * launcher from that folder, against a project elsewhere, so the copy, the argv and the whitelist are
 * all exercised together.
 */
describe('the agent workspace', () => {
  it('gives a run its scripts and a launcher that checks a project from another folder, and nothing else', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'dc-workspace-test-'));
    const workspace = createAgentWorkspace();
    try {
      expect(existsSync(join(workspace.dir, 'tingly-design.mjs'))).toBe(true);
      for (const name of ['new-project.mjs', 'image-gen.mjs', 'dash-query.mjs']) expect(existsSync(join(workspace.dir, 'scripts', name)), name).toBe(true);

      const projects = join(tmp, 'projects');
      const project = join(projects, 'demo');
      mkdirSync(project, { recursive: true });
      writeFileSync(join(project, 'canvas.json'), JSON.stringify({ v: 3, title: 'Demo', boards: {}, order: [], notes: {}, pages: [], designSystems: [] }));
      const env = { ...process.env, DC_PROJECTS: projects };
      const run = (args: string[]) => spawnSync(process.execPath, [join(workspace.dir, 'tingly-design.mjs'), ...args], { cwd: workspace.dir, env, encoding: 'utf8', timeout: 120_000 });

      const checked = run(['check', project, '--json']);
      expect(checked.stderr).not.toContain('Error');
      expect(checked.status, checked.stderr).toBe(0);
      const report = JSON.parse(checked.stdout);
      expect(report.name).toBe('demo');
      expect(report.kind).toBe('design');
      expect(Array.isArray(report.problems)).toBe(true);

      // the launcher is not a shell: a subcommand it does not know is refused before anything runs
      const refused = run(['rm', '-rf', 'projects']);
      expect(refused.status).toBe(2);
      expect(refused.stderr).toContain('usage');

      // nor is it a way to write outside the project: --out is not one of the options a run may pass
      const outside = run(['check', project, '--json', '--out', join(tmp, 'elsewhere')]);
      expect(outside.status).toBe(2);
      expect(outside.stderr).toContain('option not allowed: --out');
      const exported = run(['export', project, '--as', 'png', '--out', join(tmp, 'elsewhere')]);
      expect(exported.status).toBe(2);
      expect(exported.stderr).toContain('option not allowed: --out');

      // a motion run reads its timing through the launcher, but never edits through it
      const piece = join(projects, 'piece');
      mkdirSync(join(piece, 'scenes'), { recursive: true });
      writeFileSync(join(piece, 'motion.json'), JSON.stringify({ v: 1, title: 'P', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['a'], audio: [], faces: {} }));
      writeFileSync(join(piece, 'scenes', 'a.html'), '<section id="a" data-duration="2s"><h1 id="t" data-in="rise">Hi</h1></section>\n');
      const outline = run(['motion', 'outline', piece, '--json']);
      expect(outline.status, outline.stderr).toBe(0);
      expect(JSON.parse(outline.stdout).scenes[0].elements[1]).toMatchObject({ id: 't', in: 'rise' });
      const sample = run(['motion', 'sample', piece, '--at', '0', '--json']);
      expect(sample.status, sample.stderr).toBe(0);
      const edit = run(['motion', 'edit', piece, '--ops', '[]']);
      expect(edit.status).toBe(2);
      expect(edit.stderr).toContain('usage');
      // the effects catalog may be searched and used, never saved to "my effects" (the person's choice); look takes its own options only
      const list = run(['effects', 'list', piece, '--json']);
      expect(list.status, list.stderr).toBe(0);
      expect(JSON.parse(list.stdout)).toHaveProperty('effects');
      const save = run(['effects', 'save', piece, '--effect', 'x']);
      expect(save.status).toBe(2);
      expect(save.stderr).toContain('usage');
      const out = run(['motion', 'look', piece, '--out', '/tmp/x.png']);
      expect(out.status).toBe(2);
      expect(out.stderr).toContain('option not allowed');
    } finally {
      workspace.cleanup();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
