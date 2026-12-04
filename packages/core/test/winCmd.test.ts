import { describe, expect, it } from 'vitest';
import { escapeCmdArg, escapeCmdCommand, windowsCmdLine } from '../src/winCmd';

describe('a cmd.exe command line', () => {
  it('escapes a path with spaces as the command', () => {
    expect(escapeCmdCommand('C:\\Program Files\\Claude\\claude.cmd')).toBe('C:\\Program^ Files\\Claude\\claude.cmd');
  });

  it('escapes spaces, quotes and metacharacters in an argument', () => {
    expect(escapeCmdArg('hello world')).toBe('^"hello^ world^"');
    expect(escapeCmdArg('C:\\a b\\c')).toBe('^"C:\\a^ b\\c^"');
    expect(escapeCmdArg('a&b')).toBe('^"a^&b^"');
    expect(escapeCmdArg('a|b<c>d')).toBe('^"a^|b^<c^>d^"');
    expect(escapeCmdArg('%PATH%')).toBe('^"^%PATH^%^"');
  });

  it('handles the empty argument, trailing backslashes and an inner quote', () => {
    expect(escapeCmdArg('')).toBe('^"^"');
    expect(escapeCmdArg('a\\')).toBe('^"a\\\\^"');
    expect(escapeCmdArg('a"b')).toBe('^"a\\^"b^"');
  });

  it('double-escapes for a shim that re-parses its arguments', () => {
    expect(escapeCmdArg('hello world', true)).toBe('^^^"hello^^^ world^^^"');
  });

  it('puts the command first and one space between arguments', () => {
    expect(windowsCmdLine('C:\\tools\\claude.cmd', ['--version'])).toBe('C:\\tools\\claude.cmd ^"--version^"');
    expect(windowsCmdLine('C:\\Program Files\\claude.cmd', ['-p', 'a b'])).toBe('C:\\Program^ Files\\claude.cmd ^"-p^" ^"a^ b^"');
  });
});
