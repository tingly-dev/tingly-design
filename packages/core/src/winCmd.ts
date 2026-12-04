/**
 * A command line that `cmd.exe /d /s /c` parses once, for the `.cmd` / `.bat` wrappers npm and other
 * installers write on Windows. The escaping is the one cross-spawn uses (qntm.org/cmd): every argument is
 * wrapped in quotes, its backslashes and quotes are escaped, and the command line is then caret-escaped so
 * cmd.exe does not split on spaces or act on `& | < > ( ) % ! ^ " \``.
 *
 * This is only for the command line; multi-line user text is never put in it (.design/claude-locate.md §3.1).
 */

const META = /([()\][%!^"`<>&|;, *?])/g;

/** The command itself (a path or a name) as one cmd.exe token. */
export function escapeCmdCommand(arg: string): string {
  return String(arg).replace(META, '^$1');
}

/** One argument, escaped for one parse by `cmd.exe` (and by the wrapper's `%*`, hence `doubleEscape`). */
export function escapeCmdArg(arg: string, doubleEscape = false): string {
  let s = String(arg);
  // A run of backslashes before a double quote doubles, and the quote itself is escaped.
  s = s.replace(/(?=(\\+?)?)\1"/g, '$1$1\\"');
  // A run of backslashes at the end doubles (the closing quote will follow it).
  s = s.replace(/(?=(\\+?)?)\1$/, '$1$1');
  s = `"${s}"`;
  s = s.replace(META, '^$1');
  if (doubleEscape) s = s.replace(META, '^$1');
  return s;
}

/** The inner command line for `cmd.exe /d /s /c "<this>"`. */
export function windowsCmdLine(command: string, args: readonly string[]): string {
  return [escapeCmdCommand(command), ...args.map((a) => escapeCmdArg(a))].join(' ');
}
