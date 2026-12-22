/**
 * Which git repository a project commits to (.design/project-git.md): only its own. A repository
 * counts when its work tree's top is the project folder and its git folder lies inside that folder;
 * one around it (the projects folder, a home folder kept in git, a code repository the folder sits
 * in) or a `.git` file pointing elsewhere is never used, so a commit cannot land in someone else's
 * history. Pure: the backends ask git (`rev-parse --show-toplevel --git-common-dir`, absolute, real
 * paths) and hand the answer here, Node directly and Go through Goja.
 */

/** What the server keeps beside a project's files for this machine only: never committed, never touched by a jump back. */
export const GIT_LOCAL = ['.journal.jsonl', '.runs.json', '.claude-session.json', '.transcript.jsonl', '.image.json', '.references.json', 'renders/', '.history/'] as const;

/** True when a project-relative path is local state (`GIT_LOCAL`). */
export function gitLocalPath(rel: string): boolean {
  return GIT_LOCAL.some((f) => (f.endsWith('/') ? rel.startsWith(f) : rel === f));
}

/** What git found from the project folder: the work tree's top and the git folder, both absolute. */
export interface GitFound {
  top: string;
  gitDir: string;
}

/**
 * The project's own repository (`repo`, its folder) or none; `outer` names a repository git found
 * that is not the project's own, so the commit dialog can say it is left alone.
 */
export interface ProjectRepo {
  repo: string | null;
  outer: string | null;
}

const drive = /^[A-Za-z]:[\\/]/;

/** A path in one spelling for comparison: forward slashes, no trailing slash, a Windows path in lower case. */
function norm(p: string): string {
  const s = p.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
  return drive.test(p) ? s.toLowerCase() : s;
}

/** `p` is `dir` or inside it. */
function within(dir: string, p: string): boolean {
  const d = norm(dir);
  const q = norm(p);
  return q === d || q.startsWith(d === '/' ? '/' : d + '/');
}

export function projectRepo(project: string, found: GitFound | null): ProjectRepo {
  if (!found) return { repo: null, outer: null };
  if (norm(found.top) === norm(project) && within(project, found.gitDir)) return { repo: project, outer: null };
  return { repo: null, outer: found.top };
}
