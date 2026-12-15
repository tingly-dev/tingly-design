import type { ApiClient } from './apiContract';
import { backendSupports, type Health } from './apiTypes';
import type { ProjectCard } from './launcher';

/** Bind a health snapshot and original project cards. A missing action is unavailable.
 * No implicit refresh or retry: destinations, trash ids and ApiErrors belong to the caller. */
export function projectActions(
  api: Pick<ApiClient, 'patchProject' | 'duplicateProject' | 'trashProject' | 'trash' | 'restoreTrashed'>,
  { backendCapabilities: caps, duplicateProject }: Pick<Health, 'backendCapabilities' | 'duplicateProject'>,
) {
  const write = backendSupports(caps, 'write');
  const rename = write && backendSupports(caps, 'renameProject');
  const duplicate = backendSupports(caps, 'duplicateProject', duplicateProject);
  const remove = write && backendSupports(caps, 'trashProject');
  return {
    trash: backendSupports(caps, 'trash') ? () => api.trash() : undefined,
    restore: write && backendSupports(caps, 'restoreTrashed') ? (id: string) => api.restoreTrashed(id) : undefined,
    forProject({ name, path }: Pick<ProjectCard, 'name' | 'path'>) {
      return {
        rename: rename ? async (draft: string) => {
          const title = draft.trim();
          if (!title) throw new RangeError('title');
          return api.patchProject(name, { title });
        } : undefined,
        /** `newName` is the host's own folder name (a UUID, say); omitted, the server picks a free one. */
        duplicate: duplicate && !path ? (newName?: string) => api.duplicateProject(name, newName) : undefined,
        remove: remove && !path ? () => api.trashProject(name) : undefined,
      };
    },
  };
}
