import { describe, expect, it } from 'vitest';
import { claudeCandidates, commonClaudeDirs, executableSuffixes, expandClaudePath, joinPath, locateClaude, type ClaudeLocateInput } from '../src/claudeLocate';

const winHome = 'C:\\Users\\me';
const winEnv = (extra: Record<string, string | undefined> = {}) => ({ Path: 'C:\\Windows\\system32', PATHEXT: '.COM;.EXE;.BAT;.CMD', USERPROFILE: winHome, ...extra });

/** A Windows-like case-insensitive set of files. */
const winFiles = (...paths: string[]) => {
  const set = new Set(paths.map((p) => p.toLowerCase()));
  return (p: string) => set.has(p.toLowerCase());
};
const answers = (versions: Record<string, string> = {}, fallback = '1.0.0 (Claude Code)') => (p: string) => versions[p.toLowerCase()] ?? (Object.keys(versions).length ? null : fallback);

const locate = (input: Partial<ClaudeLocateInput> & Pick<ClaudeLocateInput, 'exists' | 'probe'>): ReturnType<typeof locateClaude> =>
  locateClaude({ platform: 'win32', env: winEnv(), home: winHome, ...input });

describe('locateClaude on Windows', () => {
  it('finds the npm shim on the PATH, trying PATHEXT extensions', () => {
    const npm = 'C:\\Users\\me\\AppData\\Roaming\\npm';
    const found = locate({
      env: winEnv({ Path: `C:\\Windows\\system32;${npm}` }),
      exists: winFiles(`${npm}\\claude.cmd`),
      probe: () => '2.1.0 (Claude Code)',
    });
    expect(found).toEqual({ path: `${npm}\\claude.CMD`, version: '2.1.0 (Claude Code)', source: 'path' });
  });

  it('prefers an .exe over a .cmd in the same folder (PATHEXT order)', () => {
    const dir = 'C:\\tools';
    const probed: string[] = [];
    const found = locate({
      env: winEnv({ Path: dir }),
      exists: winFiles(`${dir}\\claude.exe`, `${dir}\\claude.cmd`),
      probe: (p) => {
        probed.push(p);
        return '1.2.3';
      },
    });
    expect(found.path).toBe(`${dir}\\claude.EXE`);
    expect(probed).toEqual([`${dir}\\claude.EXE`]);
  });

  it('uses PATHEXT in the order it is given', () => {
    const dir = 'C:\\tools';
    const found = locate({
      env: winEnv({ Path: dir, PATHEXT: '.CMD;.EXE' }),
      exists: winFiles(`${dir}\\claude.exe`, `${dir}\\claude.cmd`),
      probe: () => '1.0.0',
    });
    expect(found.path).toBe(`${dir}\\claude.CMD`);
  });

  it('finds npm’s global folder when the server’s PATH does not have it', () => {
    const npm = 'C:\\Users\\me\\AppData\\Roaming\\npm';
    const found = locate({
      env: winEnv({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }),
      exists: winFiles(`${npm}\\claude.cmd`),
      probe: () => '2.0.0',
    });
    expect(found).toEqual({ path: `${npm}\\claude.CMD`, version: '2.0.0', source: 'common' });
  });

  it('finds the native installer under %USERPROFILE%\\.local\\bin', () => {
    const exe = `${winHome}\\.local\\bin\\claude.exe`;
    const found = locate({ env: winEnv(), exists: winFiles(exe), probe: () => '2.1.0' });
    expect(found.path?.toLowerCase()).toBe(exe.toLowerCase());
    expect(found.source).toBe('common');
  });

  it('knows where AppData is when the host trimmed APPDATA out of the environment', () => {
    const npm = `${winHome}\\AppData\\Roaming\\npm\\claude.cmd`;
    const found = locate({ env: winEnv({ Path: 'C:\\Windows\\system32' }), exists: winFiles(npm), probe: () => '2.1.0' });
    expect(found.path?.toLowerCase()).toBe(npm.toLowerCase());
    expect(found.source).toBe('common');
  });

  it('takes a saved path with spaces and Chinese characters, stripping its quotes', () => {
    const exe = 'C:\\Program Files\\Claude 测试\\claude.cmd';
    const found = locate({ configured: `"${exe}"`, configuredSource: 'saved', exists: winFiles(exe), probe: () => '2.1.0' });
    expect(found).toEqual({ path: exe, version: '2.1.0', source: 'saved' });
  });

  it('appends PATHEXT to a saved path without an extension', () => {
    const found = locate({ configured: 'C:\\tools\\claude', configuredSource: 'saved', exists: winFiles('C:\\tools\\claude.exe'), probe: () => '2.1.0' });
    expect(found).toEqual({ path: 'C:\\tools\\claude.EXE', version: '2.1.0', source: 'saved' });
  });

  it('searches the PATH for a saved bare name', () => {
    const dir = 'C:\\bin';
    const found = locate({ configured: 'claude', configuredSource: 'env', env: winEnv({ Path: dir }), exists: winFiles(`${dir}\\claude.cmd`), probe: () => '3.0.0' });
    expect(found).toEqual({ path: `${dir}\\claude.CMD`, version: '3.0.0', source: 'env' });
  });

  it('expands %APPDATA% in a saved path', () => {
    const found = locate({
      configured: '%APPDATA%\\npm\\claude.cmd',
      configuredSource: 'saved',
      env: winEnv({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }),
      exists: winFiles('C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd'),
      probe: () => '2.1.0',
    });
    expect(found).toEqual({ path: 'C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd', version: '2.1.0', source: 'saved' });
  });

  it('falls back to the PATH when the saved path stopped answering, and says so', () => {
    const dir = 'C:\\bin';
    const found = locate({ configured: 'C:\\old\\claude.cmd', configuredSource: 'saved', env: winEnv({ Path: dir }), exists: winFiles(`${dir}\\claude.cmd`), probe: () => '2.1.0' });
    expect(found).toEqual({ path: `${dir}\\claude.CMD`, version: '2.1.0', source: 'path', stale: 'C:\\old\\claude.cmd' });
  });

  it('falls back to a usual install folder when the PATH has nothing', () => {
    const npm = 'C:\\Users\\me\\AppData\\Roaming\\npm';
    const found = locate({
      configured: 'C:\\old\\claude.cmd',
      configuredSource: 'saved',
      env: winEnv({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }),
      exists: winFiles(`${npm}\\claude.cmd`),
      probe: () => '2.1.0',
    });
    expect(found.source).toBe('common');
    expect(found.stale).toBe('C:\\old\\claude.cmd');
  });

  it('keeps looking when an existing candidate does not answer', () => {
    const dir = 'C:\\bin';
    const other = 'C:\\other';
    const found = locate({
      env: winEnv({ Path: `${dir};${other}` }),
      exists: winFiles(`${dir}\\claude.exe`, `${other}\\claude.cmd`),
      probe: answers({ [`${other}\\claude.cmd`.toLowerCase()]: '4.0.0' }),
    });
    expect(found).toEqual({ path: `${other}\\claude.CMD`, version: '4.0.0', source: 'path' });
  });

  it('creates no candidates for a directory with a trailing separator twice', () => {
    const list = claudeCandidates({ platform: 'win32', env: winEnv({ Path: 'C:\\bin;C:\\bin\\' }), home: winHome });
    expect(list.filter((c) => c.path.toLowerCase() === 'c:\\bin\\claude.cmd')).toHaveLength(1);
  });

  it('answers nothing when nothing exists', () => {
    expect(locate({ exists: () => false, probe: () => '1.0.0' })).toEqual({ path: null });
  });

  it('reports the saved value as stale when nothing answers', () => {
    expect(locate({ configured: 'C:\\old\\claude.cmd', configuredSource: 'saved', exists: () => false, probe: () => null })).toEqual({ path: null, stale: 'C:\\old\\claude.cmd' });
  });
});

describe('locateClaude on Linux and macOS', () => {
  const linux = (extra: Partial<ClaudeLocateInput> = {}): ReturnType<typeof locateClaude> =>
    locateClaude({ platform: 'linux', env: { PATH: '/usr/local/bin:/home/me/.local/bin' }, home: '/home/me', exists: () => false, probe: () => '2.1.0', ...extra });

  it('finds claude on the PATH, with no extension', () => {
    const found = linux({ exists: (p) => p === '/home/me/.local/bin/claude' });
    expect(found).toEqual({ path: '/home/me/.local/bin/claude', version: '2.1.0', source: 'path' });
  });

  it('does not append extensions outside Windows', () => {
    expect(executableSuffixes('linux', {})).toEqual(['']);
    expect(executableSuffixes('darwin', {})).toEqual(['']);
  });

  it('uses ~/.local/bin when the PATH does not have it', () => {
    const found = linux({ env: { PATH: '/usr/bin' }, exists: (p) => p === '/home/me/.local/bin/claude' });
    expect(found.source).toBe('common');
    expect(found.path).toBe('/home/me/.local/bin/claude');
  });

  it('finds Homebrew on macOS', () => {
    const found = locateClaude({ platform: 'darwin', env: { PATH: '/usr/bin' }, home: '/Users/me', exists: (p) => p === '/opt/homebrew/bin/claude', probe: () => '2.0.0' });
    expect(found).toEqual({ path: '/opt/homebrew/bin/claude', version: '2.0.0', source: 'common' });
  });

  it('takes an explicit path, expanding ~', () => {
    const found = linux({ configured: '~/tools/claude', configuredSource: 'saved', exists: (p) => p === '/home/me/tools/claude' });
    expect(found).toEqual({ path: '/home/me/tools/claude', version: '2.1.0', source: 'saved' });
  });

  it('searches the colon-separated PATH for a saved bare name', () => {
    const found = linux({ configured: 'claude', configuredSource: 'env', exists: (p) => p === '/usr/local/bin/claude' });
    expect(found).toEqual({ path: '/usr/local/bin/claude', version: '2.1.0', source: 'env' });
  });

  it('expands $HOME and ${HOME}', () => {
    expect(expandClaudePath('linux', '$HOME/bin/claude', { HOME: '/home/me' }, '/home/me')).toBe('/home/me/bin/claude');
    expect(expandClaudePath('linux', '${HOME}/bin/claude', { HOME: '/home/me' }, '/home/me')).toBe('/home/me/bin/claude');
  });

  it('joins with the platform separator', () => {
    expect(joinPath('linux', '/home/me', '.local', 'bin')).toBe('/home/me/.local/bin');
    expect(joinPath('win32', 'C:\\Users\\me', '.local', 'bin')).toBe('C:\\Users\\me\\.local\\bin');
  });
});

describe('commonClaudeDirs', () => {
  it('lists npm, the native installer and the other package managers on Windows', () => {
    const dirs = commonClaudeDirs('win32', winEnv({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }), winHome);
    expect(dirs).toContain('C:\\Users\\me\\.local\\bin');
    expect(dirs).toContain('C:\\Users\\me\\AppData\\Roaming\\npm');
    expect(dirs).toContain('C:\\Users\\me\\AppData\\Local\\pnpm');
    expect(dirs).toContain('C:\\Users\\me\\.bun\\bin');
    expect(dirs).toContain('C:\\Users\\me\\scoop\\shims');
  });
});
