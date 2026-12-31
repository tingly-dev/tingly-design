import { describe, expect, it } from 'vitest';
import { scopePath, scopeRules, scopeVerdict } from '../src/agentScope';
import { agentBrief } from '../src/agentBrief';

describe('scopePath', () => {
  it('resolves . and .., normalizes separators and refuses what it cannot bound', () => {
    expect(scopePath('/p/deck/./a/../b.html')).toBe('/p/deck/b.html');
    expect(scopePath('C:\\Work\\Deck\\a.html')).toBe('c:/work/deck/a.html');
    for (const p of ['a.html', '~/x', '/..', '/a/../../b', '', '//server/share/x', '/a\0b', 3, null]) expect(scopePath(p), String(p)).toBeNull();
  });
});

describe('scopeRules', () => {
  it('writes absolute rules, never a bare tool, and no rule for a folder the syntax cannot hold', () => {
    const r = scopeRules({ read: ['/skills'], write: ['/p/My Deck, v2', '/p/odd(1)', '/', 'rel'], deny: ['/p/My Deck, v2/ref', 'C:\\refs'] });
    expect(r.allow).toEqual(['Edit(//p/My Deck, v2/**)']);
    expect(r.deny).toEqual(['Edit(//p/My Deck, v2/ref/**)', 'Edit(//c/refs/**)']);
    expect(r.tools).toEqual(['default']);
    expect(r.permissionMode).toBe('default');
  });
});

describe('scopeVerdict', () => {
  const scope = { read: ['/refs/a'], write: ['/p/deck'], deny: ['/p/deck/sub-ref'] };
  it('is inside for project files and readable folders', () => {
    expect(scopeVerdict(scope, 'Write', { file_path: '/p/deck/new.html' })).toEqual({ inside: true });
    expect(scopeVerdict(scope, 'Grep', { path: '/refs/a/x' })).toEqual({ inside: true });
    expect(scopeVerdict(scope, 'Glob', { pattern: '/p/deck/**/*.html' })).toEqual({ inside: true });
    expect(scopeVerdict(scope, 'Glob', { pattern: '*.html', path: '/p/deck' })).toEqual({ inside: true });
  });
  it('is outside for a sibling with the same prefix, a traversal, a denied folder, or a write to a read-only folder', () => {
    for (const [tool, input] of [
      ['Write', { file_path: '/p/deck2/a' }],
      ['Edit', { file_path: '/p/deck/../x' }],
      ['Edit', { file_path: '/p/deck/sub-ref/a' }],
      ['Write', { file_path: '/refs/a/x' }],
      ['Glob', { pattern: '*.md', path: '/p/deck/../..' }],
      ['Glob', { pattern: '/etc/*', path: '/p/deck' }],
    ] as const)
      expect(scopeVerdict(scope, tool, input), `${tool} ${JSON.stringify(input)}`).toEqual({ inside: false, why: 'outside' });
  });
  it('is unbounded for a file tool with no scope, a path it cannot resolve, or a shell ask that says nothing', () => {
    expect(scopeVerdict(scope, 'Bash', { command: 'ls' })).toEqual({ inside: false, why: 'unbounded' });
    expect(scopeVerdict(undefined, 'Read', { file_path: '/p/deck/a' })).toEqual({ inside: false, why: 'unbounded' });
    expect(scopeVerdict(scope, 'Read', { file_path: 'a' })).toEqual({ inside: false, why: 'unbounded' });
    expect(scopeVerdict(scope, 'Glob', { pattern: '../../out/*', path: '/p/deck' })).toEqual({ inside: false, why: 'unbounded' });
    expect(scopeVerdict(scope, 'Grep', { pattern: 'x', glob: 'a/../../*', path: '/p/deck' })).toEqual({ inside: false, why: 'unbounded' });
    expect(scopeVerdict(scope, 'Grep', { pattern: '../x', path: '/p/deck' })).toEqual({ inside: true });
  });
  it('bounds only paths: a shell is judged by the path Claude Code names, every other tool is open', () => {
    // Claude Code asks about a command that names a path outside the run's folders: refused
    expect(scopeVerdict(scope, 'Bash', { command: 'cp a /etc/x' }, { blockedPath: '/etc/x' })).toEqual({ inside: false, why: 'outside' });
    expect(scopeVerdict(scope, 'Bash', { command: 'cat /etc/x' }, { blockedPath: '/etc/x', reasonType: 'other' })).toEqual({ inside: false, why: 'outside' });
    // a command whose reach it cannot read (an interpreter, a network call): runs
    expect(scopeVerdict(scope, 'Bash', { command: 'python3 x.py' }, { reasonType: 'other' })).toEqual({ inside: true, auto: true });
    expect(scopeVerdict(scope, 'PowerShell', { command: 'x' }, { reasonType: 'rule' })).toEqual({ inside: false, why: 'unbounded' });
    for (const tool of ['WebFetch', 'WebSearch', 'Task', 'TodoWrite', 'mcp__x__y']) expect(scopeVerdict(scope, tool, {}), tool).toEqual({ inside: true, auto: true });
    expect(scopeVerdict(undefined, 'WebFetch', { url: 'https://x' })).toEqual({ inside: true, auto: true });
    // a tool that waits for the person still goes to them
    expect(scopeVerdict(scope, 'AskUserQuestion', {})).toEqual({ inside: true });
  });
});

describe('agentBrief scope', () => {
  it('hands a host the same boundary the built-in run keeps', () => {
    const b = agentBrief({ kind: 'docs', project: 'n', dir: '/p/n', absProject: '/p/n', skillFile: '/s/docs/SKILL.md', replyLanguage: '', ask: { prompt: 'x' }, kindTools: false, newProject: false, images: false, cli: null, readDirs: ['/s', '/refs/r'], writeDirs: ['/real/n'], denyDirs: ['/s'] });
    expect(b.scope).toEqual({ read: ['/s', '/refs/r'], write: ['/p/n', '/real/n'], deny: ['/s'] });
    expect(b.allowedTools).toEqual(['Edit(//p/n/**)', 'Edit(//real/n/**)', 'WebFetch', 'WebSearch']);
    expect(b.disallowedTools).toEqual(['Edit(//s/**)']);
    expect(b.allowedTools.some((t) => /^(Read|Edit|Write|Glob|Grep)$/.test(t))).toBe(false);
  });
});

describe('single-file grants (a file opened on its own)', () => {
  const scope = { read: ['/skills'], write: ['/state/doc'], files: ['/home/me/notes/README.md', '/real/notes/README.md'] };
  it('writes an exact read and edit rule per file, never its folder', () => {
    const r = scopeRules(scope);
    expect(r.allow).toEqual(['Edit(//state/doc/**)', 'Read(//home/me/notes/README.md)', 'Edit(//home/me/notes/README.md)', 'Read(//real/notes/README.md)', 'Edit(//real/notes/README.md)']);
    expect(r.allow.some((x) => x.includes('/notes/**') || x.endsWith('/notes)'))).toBe(false);
    expect(scopeRules({ read: [], write: [], files: ['/n/[draft].md', 'rel.md'] }).allow).toEqual([]);
  });
  it('lets the person answer only for that exact file, as given or as it really is', () => {
    for (const [tool, input] of [
      ['Read', { file_path: '/home/me/notes/README.md' }],
      ['Edit', { file_path: '/home/me/notes/./README.md' }],
      ['Write', { file_path: '/real/notes/README.md' }],
      ['Grep', { pattern: 'x', path: '/home/me/notes/README.md' }],
    ] as const)
      expect(scopeVerdict(scope, tool, input), `${tool} ${JSON.stringify(input)}`).toEqual({ inside: true });
  });
  it('refuses its folder, its siblings, a new file beside it and a name that only starts the same', () => {
    for (const [tool, input] of [
      ['Read', { file_path: '/home/me/notes/secret.txt' }],
      ['Write', { file_path: '/home/me/notes/new.md' }],
      ['Edit', { file_path: '/home/me/notes/README.md.bak' }],
      ['Read', { file_path: '/home/me/notes' }],
      ['Grep', { pattern: 'x', path: '/home/me/notes' }],
      ['Glob', { pattern: '*', path: '/home/me/notes' }],
      ['Glob', { pattern: '/home/me/notes/README.md' }],
      ['Write', { file_path: '/home/me/notes/README.md/x' }],
    ] as const)
      expect(scopeVerdict(scope, tool, input), `${tool} ${JSON.stringify(input)}`).toEqual({ inside: false, why: 'outside' });
    expect(scopeVerdict(scope, 'Bash', { command: 'cat /home/me/notes/secret.txt' })).toEqual({ inside: false, why: 'unbounded' });
  });
  it('a denied folder still wins over a file inside it', () => {
    expect(scopeVerdict({ ...scope, deny: ['/home/me/notes'] }, 'Edit', { file_path: '/home/me/notes/README.md' })).toEqual({ inside: false, why: 'outside' });
  });
  it('reaches the brief: a host gets the same file grant', () => {
    const b = agentBrief({ kind: 'docs', project: 'n', dir: '/state/doc', absProject: '/state/doc', skillFile: '/skills/docs/SKILL.md', replyLanguage: '', ask: { prompt: 'x' }, kindTools: false, newProject: false, images: false, cli: null, readDirs: ['/skills'], files: ['/home/me/notes/README.md'] });
    expect(b.scope.files).toEqual(['/home/me/notes/README.md']);
    expect(b.allowedTools).toEqual(['Edit(//state/doc/**)', 'Read(//home/me/notes/README.md)', 'Edit(//home/me/notes/README.md)', 'WebFetch', 'WebSearch']);
  });
});
