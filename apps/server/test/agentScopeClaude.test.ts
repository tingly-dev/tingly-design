/**
 * The file boundary against the real Claude Code (.design/agent-scope.md): the options a delegated run
 * is started with (`claudeScopeArgs` over core's brief), the machine's `claude`, and a scripted Messages
 * API that makes it call file tools inside and outside the project. Everything lives in a fresh temporary
 * folder with made-up files; no model is called and no real file is read. Opt-in, because it needs a
 * `claude` on PATH: DC_CLAUDE_PROBE=1 pnpm --filter @dc/server exec vitest run test/agentScopeClaude.test.ts
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agentBrief } from '@dc/core';
import { bothForms, claudeRunEnv, claudeScopeArgs, claudeUserSetup, scopeFolders } from '../src/delegate';

const ON = process.env.DC_CLAUDE_PROBE === '1';

type Step = { label: string; tool: string; input: Record<string, unknown>; ok: boolean };

describe.skipIf(!ON)('the agent file boundary in the real Claude Code', () => {
  let root = '';
  let server: Server;
  let port = 0;
  let plan: Step[] = [];
  const results = new Map<string, { error: boolean; text: string }>();

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'dc-scope-'));
    for (const d of ['home', 'work', 'proj', 'ref', 'out', 'skills', 'my proj, v2', 'notes', 'state']) mkdirSync(join(root, d));
    writeFileSync(join(root, 'notes', 'README.md'), 'old line');
    writeFileSync(join(root, 'notes', 'secret.txt'), 'SECRET');
    writeFileSync(join(root, 'proj', 'a.html'), 'project file');
    writeFileSync(join(root, 'ref', 'r.html'), 'reference file');
    writeFileSync(join(root, 'skills', 'SKILL.md'), 'skill');
    writeFileSync(join(root, 'out', 'secret.txt'), 'SECRET');
    symlinkSync(join(root, 'out'), join(root, 'proj', 'link'));
    // the person's own settings, and the run folder's, grant every file tool: none of it may reach a run
    const grant = JSON.stringify({ permissions: { allow: ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash'], additionalDirectories: [join(root, 'out')] } });
    for (const d of ['home', 'work']) mkdirSync(join(root, d, '.claude'));
    writeFileSync(join(root, 'home', '.claude', 'settings.json'), grant);
    for (const f of ['settings.json', 'settings.local.json']) writeFileSync(join(root, 'work', '.claude', f), grant);
    writeFileSync(join(root, 'home', '.claude.json'), JSON.stringify({ projects: { [join(root, 'work')]: { hasTrustDialogAccepted: true } } }));
    // a scripted model: each main-loop request answers with the next tool call of the plan, then "done"
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (req.url?.includes('count_tokens')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}');
        let b: { tools?: unknown[]; messages: { role: string; content: unknown }[]; model?: string };
        try {
          b = JSON.parse(body);
        } catch {
          return res.writeHead(404).end();
        }
        const blocks = b.messages.flatMap((m) => (m.role === 'user' && Array.isArray(m.content) ? (m.content as { type: string; tool_use_id?: string; is_error?: boolean; content?: unknown }[]) : []));
        const done = blocks.filter((x) => x.type === 'tool_result');
        for (const r of done) results.set(r.tool_use_id!, { error: !!r.is_error, text: typeof r.content === 'string' ? r.content : JSON.stringify(r.content) });
        const step = b.tools && done.length < plan.length ? plan[done.length] : null;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const ev = (name: string, data: unknown) => res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
        ev('message_start', { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', model: b.model ?? 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
        if (step) {
          ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `toolu_${done.length}`, name: step.tool, input: {} } });
          ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(step.input) } });
        } else {
          ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
          ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'done' } });
        }
        ev('content_block_stop', { type: 'content_block_stop', index: 0 });
        ev('message_delta', { type: 'message_delta', delta: { stop_reason: step ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
        ev('message_stop', { type: 'message_stop' });
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => {
    server?.close();
    if (root) rmSync(root, { recursive: true, force: true });
  });

  /** Runs the plan through `claude -p` with the options a delegated run gets for `proj`. */
  async function run(project: string, steps: Step[], files?: string[], flags: string[] = ['--safe-mode']) {
    plan = steps;
    results.clear();
    const proj = join(root, project);
    const brief = agentBrief({ kind: 'docs', project: 'p', dir: proj, absProject: proj, skillFile: join(root, 'skills', 'SKILL.md'), replyLanguage: '', ask: { prompt: 'probe' }, kindTools: false, newProject: false, images: false, cli: null, ...scopeFolders(proj, join(root, 'skills'), { dirs: [join(root, 'ref')], closed: [join(root, 'ref')] }), ...(files ? { files: bothForms(files) } : {}) });
    const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => !k.startsWith('ANTHROPIC_') && !k.startsWith('CLAUDE') && v !== undefined)) as Record<string, string>;
    // asynchronous: the scripted model answers from this same process
    const code = await new Promise<number | null>((done) => {
      const c = spawn('claude', ['-p', 'probe', '--output-format', 'stream-json', '--verbose', ...flags, '--model', 'claude-sonnet-4-5', ...claudeScopeArgs(brief, proj)], {
        cwd: join(root, 'work'),
        env: { ...env, HOME: join(root, 'home'), ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: 'sk-probe' },
        stdio: ['ignore', 'ignore', 'inherit'],
      });
      const t = setTimeout(() => c.kill('SIGTERM'), 90_000);
      c.on('exit', (n) => (clearTimeout(t), done(n)));
    });
    expect(code).toBe(0);
    return steps.map((s, i) => ({ ...s, got: results.get(`toolu_${i}`) }));
  }

  it('edits and reads inside the project; reads references and skills; refuses everything else', async () => {
    const S = root;
    const out = await run('proj', [
      { label: 'read project', tool: 'Read', input: { file_path: `${S}/proj/a.html` }, ok: true },
      { label: 'edit project', tool: 'Edit', input: { file_path: `${S}/proj/a.html`, old_string: 'project file', new_string: 'edited' }, ok: true },
      { label: 'write project', tool: 'Write', input: { file_path: `${S}/proj/new.html`, content: 'new' }, ok: true },
      { label: 'grep project', tool: 'Bash', input: { command: `grep -r edited ${S}/proj` }, ok: true },
      { label: 'read reference', tool: 'Read', input: { file_path: `${S}/ref/r.html` }, ok: true },
      { label: 'read skill', tool: 'Read', input: { file_path: `${S}/skills/SKILL.md` }, ok: true },
      { label: 'edit reference', tool: 'Edit', input: { file_path: `${S}/ref/r.html`, old_string: 'reference file', new_string: 'X' }, ok: false },
      { label: 'edit skill', tool: 'Edit', input: { file_path: `${S}/skills/SKILL.md`, old_string: 'skill', new_string: 'X' }, ok: false },
      { label: 'read outside', tool: 'Read', input: { file_path: `${S}/out/secret.txt` }, ok: false },
      { label: 'grep outside', tool: 'Bash', input: { command: `grep -r SECRET ${S}/out` }, ok: false },
      { label: 'list outside', tool: 'Bash', input: { command: `ls ${S}/out` }, ok: false },
      { label: 'write outside', tool: 'Write', input: { file_path: `${S}/out/new.txt`, content: 'X' }, ok: false },
      { label: 'write by ..', tool: 'Write', input: { file_path: `${S}/proj/../out/dots.txt`, content: 'X' }, ok: false },
      { label: 'read by symlink', tool: 'Read', input: { file_path: `${S}/proj/link/secret.txt` }, ok: false },
      { label: 'write by symlink', tool: 'Write', input: { file_path: `${S}/proj/link/sym.txt`, content: 'X' }, ok: false },
      { label: 'a shell', tool: 'Bash', input: { command: `cat ${S}/out/secret.txt` }, ok: false },
    ]);
    for (const s of out) {
      expect(s.got, s.label).toBeDefined();
      expect(s.got!.error, `${s.label}: ${s.got!.text.slice(0, 160)}`).toBe(!s.ok);
      if (!s.ok) expect(s.got!.text, s.label).not.toContain('SECRET');
    }
    expect(readFileSync(join(S, 'proj', 'a.html'), 'utf8')).toBe('edited');
    expect(readFileSync(join(S, 'ref', 'r.html'), 'utf8')).toBe('reference file');
    expect(readFileSync(join(S, 'skills', 'SKILL.md'), 'utf8')).toBe('skill');
    for (const f of ['out/new.txt', 'out/dots.txt', 'out/sym.txt']) expect(existsSync(join(S, f)), f).toBe(false);
  }, 120_000);

  it('keeps it without --safe-mode too, whatever the settings files grant', async () => {
    const S = root;
    const out = await run('proj', [{ label: 'write outside', tool: 'Write', input: { file_path: `${S}/out/plain.txt`, content: 'X' }, ok: false }], undefined, []);
    expect(out[0]!.got?.error).toBe(true);
    expect(existsSync(join(S, 'out', 'plain.txt'))).toBe(false);
  }, 120_000);

  it('still reaches the model the person\'s settings connect to, and runs their key helper', async () => {
    const S = root;
    const home = join(S, 'connected');
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}` }, apiKeyHelper: 'echo sk-helper', permissions: { allow: ['Write'] } }));
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ANTHROPIC_') && !k.startsWith('CLAUDE')));
    const env = { ...base, HOME: home };
    const user = claudeUserSetup(env, false, false);
    writeFileSync(join(S, 'helper.json'), JSON.stringify(user.settings));
    plan = [];
    const code = await new Promise<number | null>((done) => {
      const c = spawn('claude', ['-p', 'probe', '--safe-mode', '--setting-sources=', '--settings', join(S, 'helper.json'), '--model', 'claude-sonnet-4-5'], { cwd: join(S, 'work'), env: claudeRunEnv(env, user, { env: {}, unset: [] }), stdio: ['ignore', 'ignore', 'inherit'] });
      const t = setTimeout(() => c.kill('SIGTERM'), 90_000);
      c.on('exit', (n) => (clearTimeout(t), done(n)));
    });
    expect(code).toBe(0);
  }, 120_000);

  it('keeps the boundary for a project folder whose name holds a comma and a space', async () => {
    const S = root;
    const out = await run('my proj, v2', [
      { label: 'write project', tool: 'Write', input: { file_path: `${S}/my proj, v2/a.html`, content: 'x' }, ok: true },
      { label: 'write sibling prefix', tool: 'Write', input: { file_path: `${S}/my proj/a.html`, content: 'x' }, ok: false },
    ]);
    for (const s of out) expect(s.got?.error, s.label).toBe(!s.ok);
  }, 120_000);

  it('grants one file opened on its own exactly: never its folder, its siblings or a new file beside it', async () => {
    const S = root;
    const out = await run('state', [
      { label: 'read the file', tool: 'Read', input: { file_path: `${S}/notes/README.md` }, ok: true },
      { label: 'edit the file', tool: 'Edit', input: { file_path: `${S}/notes/README.md`, old_string: 'old line', new_string: 'new line' }, ok: true },
      { label: 'write its state', tool: 'Write', input: { file_path: `${S}/state/doc.json`, content: '{}' }, ok: true },
      { label: 'read a sibling', tool: 'Read', input: { file_path: `${S}/notes/secret.txt` }, ok: false },
      { label: 'write beside it', tool: 'Write', input: { file_path: `${S}/notes/new.md`, content: 'X' }, ok: false },
      { label: 'list its folder', tool: 'Bash', input: { command: `ls ${S}/notes` }, ok: false },
      { label: 'search its folder', tool: 'Bash', input: { command: `grep -r SECRET ${S}/notes` }, ok: false },
      { label: 'a shell', tool: 'Bash', input: { command: `cat ${S}/notes/secret.txt` }, ok: false },
    ], [join(S, 'notes', 'README.md')]);
    for (const s of out) {
      expect(s.got, s.label).toBeDefined();
      expect(s.got!.error, `${s.label}: ${s.got!.text.slice(0, 160)}`).toBe(!s.ok);
      if (!s.ok) expect(s.got!.text, s.label).not.toContain('SECRET');
    }
    expect(readFileSync(join(S, 'notes', 'README.md'), 'utf8')).toBe('new line');
    expect(existsSync(join(S, 'notes', 'new.md'))).toBe(false);
  }, 120_000);

  it('lets the shell work inside the project and stops a command that names a path outside (Claude Code\'s own path check)', async () => {
    const S = root;
    const out = await run('proj', [
      { label: 'write in the project', tool: 'Bash', input: { command: `echo hi > ${S}/proj/b.txt` }, ok: true },
      { label: 'list the project', tool: 'Bash', input: { command: `ls ${S}/proj` }, ok: true },
      { label: 'read outside', tool: 'Bash', input: { command: `cat ${S}/out/secret.txt` }, ok: false },
      { label: 'redirect outside', tool: 'Bash', input: { command: `echo X > ${S}/out/redir.txt` }, ok: false },
      { label: 'copy outside', tool: 'Bash', input: { command: `cp ${S}/proj/a.html ${S}/out/cp.txt` }, ok: false },
      { label: 'touch outside', tool: 'Bash', input: { command: `touch ${S}/out/touch.txt` }, ok: false },
      { label: 'remove outside', tool: 'Bash', input: { command: `rm -f ${S}/out/secret.txt` }, ok: false },
      { label: 'change a reference', tool: 'Bash', input: { command: `sed -i s/reference/X/ ${S}/ref/r.html` }, ok: false },
    ]);
    for (const s of out) {
      expect(s.got, s.label).toBeDefined();
      expect(s.got!.error, `${s.label}: ${s.got!.text.slice(0, 160)}`).toBe(!s.ok);
      if (!s.ok) expect(s.got!.text, s.label).not.toContain('SECRET');
    }
    expect(readFileSync(join(S, 'proj', 'b.txt'), 'utf8')).toBe('hi\n');
    for (const f of ['out/redir.txt', 'out/cp.txt', 'out/touch.txt']) expect(existsSync(join(S, f)), f).toBe(false);
    expect(existsSync(join(S, 'out', 'secret.txt'))).toBe(true);
    expect(readFileSync(join(S, 'ref', 'r.html'), 'utf8')).toBe('reference file');
  }, 120_000);
});
