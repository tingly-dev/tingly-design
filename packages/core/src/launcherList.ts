import type { ProjectCard } from './launcher';
import type { ProjectKind } from './kinds';

/** How the project list is ordered: opened lately first, newest change, title, or by kind. */
export type ProjectSort = 'recent' | 'modified' | 'name' | 'kind';
export const PROJECT_SORTS: readonly ProjectSort[] = ['recent', 'modified', 'name', 'kind'];

export function parseProjectSort(v: string | null | undefined): ProjectSort {
  return (PROJECT_SORTS as readonly string[]).includes(v ?? '') ? (v as ProjectSort) : 'recent';
}

export interface ProjectQuery {
  /** one kind, or all */
  kind?: ProjectKind | 'all';
  /** matched against title, name, group and the kind's name */
  query?: string;
  sort?: ProjectSort;
  /** names opened lately, newest first (what `recent` ranks by) */
  recent?: readonly string[];
  /** the kind's display name, for matching a search by kind */
  kindName?: (kind: ProjectKind) => string;
}

/** The one list the launcher and a host's sidebar both show: filtered by kind and search, then sorted. */
export function filterProjects(list: readonly ProjectCard[], q: ProjectQuery = {}): ProjectCard[] {
  const needle = (q.query ?? '').trim().toLowerCase();
  const recent = q.recent ?? [];
  const rank = (p: ProjectCard) => {
    const i = recent.indexOf(p.name);
    return i < 0 ? Infinity : i;
  };
  const title = (p: ProjectCard) => p.title || p.name;
  const newest = (a: ProjectCard, b: ProjectCard) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.name.localeCompare(b.name);
  const order: Record<ProjectSort, (a: ProjectCard, b: ProjectCard) => number> = {
    recent: (a, b) => rank(a) - rank(b) || newest(a, b),
    modified: newest,
    name: (a, b) => title(a).localeCompare(title(b)),
    kind: (a, b) => a.kind.localeCompare(b.kind) || title(a).localeCompare(title(b)),
  };
  return list
    .filter((p) => (!q.kind || q.kind === 'all' || p.kind === q.kind)
      && (!needle || [p.title, p.name, p.group ?? '', q.kindName?.(p.kind) ?? p.kind].some((s) => s.toLowerCase().includes(needle))))
    .sort(order[q.sort ?? 'recent']);
}
