import { INDEX_FILE } from './launcher';
import type { ProjectKind } from './kinds';

/**
 * The names the rule "which files are the project's" is built from, in one place
 * (`.design/project-files.md`). Node's walks (snapshots, zip, files pane, git, duplicate) import
 * these; Go reads the same values from `go/project_rules.json`, generated from `projectFileRules`
 * by `go/script/blank.mjs`. The walks differ on purpose in how they combine the names (the note
 * lists each site), so what is shared is the data, never one walking function: Go walks with
 * `os.Root` and a call into the embedded JS per file would be far too slow.
 */

/** The order the server checks a folder's index files in: the first one found names its kind. */
export const INDEX_PRIORITY = ['slides', 'dashboard', 'docs', 'motion', 'design', 'design-system'] as const satisfies readonly ProjectKind[];

/** A dependency folder: never a project's file, at any depth. */
export const NODE_MODULES_DIR = 'node_modules';

/** A project's rendered output (videos, snapshots): local to the machine, left out of snapshots, zips and copies. */
export const RENDERS_DIR = 'renders';

/** The folders a project keeps its own things in: none of them is a sub-project (a folder that holds an index file). */
export const SUB_RESERVED: readonly string[] = ['uploads', 'ds', 'data', 'assets', 'fonts', 'slides', 'scenes', 'tabs', 'datasets', 'files', RENDERS_DIR, NODE_MODULES_DIR];

const SUB_RESERVED_SET: ReadonlySet<string> = new Set(SUB_RESERVED);

/** A dot file or folder: the project's own local state (journal, history, transcript, git) or editor and OS litter. */
export const isHiddenName = (name: string): boolean => name.startsWith('.');

/** A folder name a sub-project cannot have: hidden, or one of a project's own folders. */
export const isSubSkipped = (folder: string): boolean => isHiddenName(folder) || SUB_RESERVED_SET.has(folder);

/** A dependency folder name, matched without regard to case: on macOS and Windows `Node_Modules` is the same folder, so a case-sensitive test would let it through. */
export const isNodeModulesName = (name: string): boolean => name.toLowerCase() === NODE_MODULES_DIR;

/**
 * Whether a path inside a project (its `/`-separated segments) is the project's own file. This is
 * the one verdict every walk agrees on; `purpose` is the only thing that changes it:
 * - `view`: the files pane, which lists what is in the folder (a render may be fetched from there);
 * - `share`: snapshots, zips and copies, which leave out what belongs to this machine.
 * Hidden segments and `node_modules` (any case) are out at any depth for both. `renders/` is only
 * the folder the project's own renders go in, so it is out of `share` at the project root and
 * nowhere else (`uploads/renders/x.png` is the person's picture) and only as that exact name.
 * Nested sub-projects are a property of the folder tree, not the path: see `isNestedProjectFolder`.
 */
export function isProjectFilePath(segments: readonly string[], purpose: 'view' | 'share'): boolean {
  if (segments.some((s) => isHiddenName(s) || isNodeModulesName(s))) return false;
  return !(purpose === 'share' && segments[0] === RENDERS_DIR);
}

/**
 * Whether a folder named `name` that holds `entries` is a project of its own, so not its parent's
 * files: it holds an index file and is not one of the project's own folders (`data/doc.json` is a
 * dashboard's data). Every walk and path check uses this, so no place sees a different set.
 */
export function isNestedProjectFolder(name: string, entries: Iterable<string>): boolean {
  if (isSubSkipped(name)) return false;
  const have = new Set(entries);
  return Object.values(INDEX_FILE).some((f) => have.has(f));
}

/** What the Go backend reads (`go/project_rules.json`); the generator writes this value and `--check` compares it. */
export function projectFileRules() {
  return {
    nodeModules: NODE_MODULES_DIR,
    renders: RENDERS_DIR,
    subReserved: [...SUB_RESERVED],
    indexPriority: [...INDEX_PRIORITY],
    indexFiles: { ...INDEX_FILE },
  };
}
