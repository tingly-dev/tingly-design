import { describe, expect, it, vi } from 'vitest';
import { projectActions, type BackendCapabilities } from '../src/contract';

const project = { name: 'work' };
const all = { write: true, renameProject: true, duplicateProject: true, trashProject: true, trash: true, restoreTrashed: true };
function fixture(backendCapabilities?: BackendCapabilities, duplicateProject = false) {
  const api = {
    patchProject: vi.fn(async () => ({ ok: true as const })),
    duplicateProject: vi.fn(async () => ({ name: 'work-copy-3' })),
    trashProject: vi.fn(async () => ({ id: 'deleted' })),
    trash: vi.fn(async () => []),
    restoreTrashed: vi.fn(async () => ({ name: 'work-2' })),
  };
  const actions = projectActions(api, { backendCapabilities, duplicateProject });
  return { api, actions, row: actions.forProject(project) };
}

describe('project actions', () => {
  it('keeps old Node operations but requires explicit copy permission', () => {
    const { row, actions } = fixture();
    expect(row.rename && row.remove && actions.trash && actions.restore).toBeTypeOf('function');
    expect(row.duplicate).toBeUndefined();
    expect(fixture(undefined, true).row.duplicate).toBeTypeOf('function');
  });

  it('never inherits legacy grants under an allowlist, even with write', () => {
    for (const caps of [{}, { write: true }, { ...all, write: false }]) {
      const { api, row, actions } = fixture(caps, true);
      expect([row.rename, row.duplicate, row.remove, actions.restore]).toEqual(Array(4).fill(undefined));
      expect(!!actions.trash).toBe('trash' in caps);
      for (const method of Object.values(api)) expect(method).not.toHaveBeenCalled();
    }
  });

  it('keeps restore independent of listing and never copies or trashes external folders', () => {
    const { actions } = fixture({ ...all, trash: false });
    expect(actions.restore).toBeTypeOf('function');
    expect(actions.trash).toBeUndefined();
    const linked = actions.forProject({ ...project, path: '~/outside' });
    expect(linked.rename).toBeTypeOf('function');
    expect([linked.remove, linked.duplicate]).toEqual([undefined, undefined]);
  });

  it('edits only the title, passes through the trash id and never guesses destinations', async () => {
    const { api, actions, row } = fixture(all);
    await expect(row.rename!('  ')).rejects.toThrow();
    expect(api.patchProject).not.toHaveBeenCalled();
    await row.rename!('  New  ');
    expect(api.patchProject).toHaveBeenCalledWith('work', { title: 'New' });
    expect(await row.duplicate!()).toEqual({ name: 'work-copy-3' });
    const { id } = await row.remove!();
    expect(await actions.trash!()).toEqual([]);
    expect(await actions.restore!(id)).toEqual({ name: 'work-2' });
    expect(api.restoreTrashed).toHaveBeenCalledWith('deleted');
  });

  it('preserves failures and never retries a mutation after a failed refresh', async () => {
    const { api, actions, row } = fixture(all);
    const conflict = { status: 409, code: 'conflict', body: {} };
    api.duplicateProject.mockRejectedValueOnce(conflict);
    await expect(row.duplicate!()).rejects.toBe(conflict);
    const offline = new Error('offline');
    api.trash.mockRejectedValueOnce(offline);
    await row.remove!();
    await expect(actions.trash!()).rejects.toBe(offline);
    expect(api.trashProject).toHaveBeenCalledTimes(1);
    expect(api.duplicateProject).toHaveBeenCalledTimes(1);
  });
});
