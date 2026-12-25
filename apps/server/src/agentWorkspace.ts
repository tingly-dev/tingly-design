/**
 * A clean place for a delegated Claude Code run (.design/agent-tools.md §6.4): a temporary folder
 * outside the product repository, so Claude Code does not load the repository's own CLAUDE.md,
 * skills or settings. The scripts the agent is allowed to run are copied in beside a small
 * `tingly-design.mjs` launcher for `check` / `export`, which forwards to the command line this
 * server itself runs. Nothing of the person's project is copied: the project is added with
 * `--add-dir` and edited where it lives.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUNDLED, ROOT } from './layout';

export interface AgentWorkspace {
  /** the folder Claude Code runs in */
  dir: string;
  /** the command that runs `check` / `export` from this folder, or null when this build cannot find its command line */
  cli: string | null;
  /** remove the folder; safe to call more than once */
  cleanup: () => void;
}

/** The scripts a delegated request may run: copied here, because the working folder is not the repository. */
const SCRIPTS = ['new-project.mjs', 'image-gen.mjs', 'dash-query.mjs'];

/** The argv that starts this build's command line, or null when it cannot be found. */
function cliArgv(): string[] | null {
  if (BUNDLED) {
    const entry = join(ROOT, 'cli.mjs');
    return existsSync(entry) ? [process.execPath, entry] : null;
  }
  try {
    // the source tree runs the TypeScript entry through tsx, whose loader is next to this server's dependencies
    const require = createRequire(import.meta.url);
    const loader = require.resolve('tsx');
    const entry = join(ROOT, 'apps', 'server', 'src', 'cli.ts');
    return existsSync(entry) ? [process.execPath, '--import', loader, entry] : null;
  } catch {
    return null;
  }
}

/** The launcher written into the workspace: `node tingly-design.mjs check|export|motion outline|sample|look|effects list|use …`, nothing else. */
const LAUNCHER = (argv: string[]) => `#!/usr/bin/env node
// Written by the Tingly Design server for one delegated run: only check, export, motion's read-only commands (outline, sample, look)
// and the effects catalog's list and use, only the options that read and draw inside the project, and only the command
// line this server runs. The agent's permission rules allow 'node tingly-design.mjs check:*', '… export:*'
// and, for a motion piece, '… motion:*' and '… effects:*', and no other shell.
import { spawn } from 'node:child_process';
const CLI = ${JSON.stringify(argv)};
const FLAGS = {
  check: ['--json', '--snapshots', '--board', '--slide', '--tab', '--view', '--format'],
  export: ['--as', '--board', '--slide', '--tab', '--view', '--format', '--scale', '--speed', '--fps', '--quality', '--width', '--height', '--files-only'],
  outline: ['--json', '--format'],
  sample: ['--json', '--format', '--at', '--only'],
  look: ['--json', '--format', '--at', '--every', '--by', '--max'],
  list: ['--json', '--query', '--scope'],
  use: ['--json', '--effect'],
};
// the command groups a run may reach besides check and export, and which of their commands (a run edits the scene files itself:
// motion's edit refuses while it runs, and saving to "my effects" is the person's choice)
const GROUPS = { motion: ['outline', 'sample', 'look'], effects: ['list', 'use'] };
const argvIn = process.argv.slice(2);
const group = Object.hasOwn(GROUPS, argvIn[0]) ? argvIn[0] : null;
const [sub, ...args] = group ? argvIn.slice(1) : argvIn;
const usage = () => console.error('usage: node tingly-design.mjs <check|export> <project> [options], or motion <outline|sample|look> <project> [options], or effects <list|use> <project> [options]');
if (group ? !GROUPS[group].includes(sub) : sub !== 'check' && sub !== 'export') {
  usage();
  process.exit(2);
}
const [project, ...rest] = args;
if (!project || project.startsWith('--')) {
  usage();
  process.exit(2);
}
// no --out: what a run makes stays in the project (renders/)
for (const option of rest) {
  if (option.startsWith('--') && !FLAGS[sub].includes(option)) {
    console.error('option not allowed: ' + option);
    process.exit(2);
  }
}
const child = spawn(CLI[0], [...CLI.slice(1), ...(group ? [group] : []), sub, project, ...rest], { stdio: 'inherit', env: process.env });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
`;

/** Make a workspace for one run. The caller removes it when the run ends. */
export function createAgentWorkspace(): AgentWorkspace {
  const dir = mkdtempSync(join(tmpdir(), 'dc-agent-'));
  const scripts = join(dir, 'scripts');
  mkdirSync(scripts, { recursive: true });
  for (const name of SCRIPTS) {
    const from = join(ROOT, 'scripts', name);
    if (existsSync(from)) copyFileSync(from, join(scripts, name));
  }
  const argv = cliArgv();
  if (argv) {
    writeFileSync(join(dir, 'tingly-design.mjs'), LAUNCHER(argv), { mode: 0o755 });
    // the launcher imports nothing from the workspace's package.json; .mjs is an ES module by itself
  }
  let gone = false;
  return {
    dir,
    cli: argv ? 'node tingly-design.mjs' : null,
    cleanup: () => {
      if (gone) return;
      gone = true;
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // the system clears its temporary folder
      }
    },
  };
}
