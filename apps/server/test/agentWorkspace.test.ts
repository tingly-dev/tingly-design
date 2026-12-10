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
    } finally {
      workspace.cleanup();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
