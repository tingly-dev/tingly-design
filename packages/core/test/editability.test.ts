import { describe, expect, it } from 'vitest';
import { canChange, keepsChanges, resolveEditability } from '../src/editability';

describe('resolveEditability', () => {
  it('edits when everything allows it', () => {
    expect(resolveEditability({ canWrite: true })).toEqual({ mode: 'edit' });
  });
  it('previews without write or in a kind preview', () => {
    expect(resolveEditability({ canWrite: false })).toEqual({ mode: 'preview', reason: 'no-write' });
    expect(resolveEditability({ canWrite: true, kindPreview: true })).toEqual({ mode: 'preview', reason: 'kind-preview' });
  });
  it('reads for a viewer, an unwritable file or a locked design system, whatever else holds', () => {
    expect(resolveEditability({ canWrite: true, viewer: true }).reason).toBe('viewer');
    expect(resolveEditability({ canWrite: true, fileWritable: false }).reason).toBe('not-writable');
    expect(resolveEditability({ canWrite: false, kindPreview: true, lock: 'code' })).toEqual({ mode: 'read', reason: 'locked-code' });
    expect(resolveEditability({ canWrite: true, lock: 'off' }).reason).toBe('locked-off');
  });
  it('changes and keeps by mode', () => {
    const e = resolveEditability({ canWrite: true, kindPreview: true });
    expect([canChange(e), keepsChanges(e)]).toEqual([true, false]);
    const r = resolveEditability({ canWrite: true, viewer: true });
    expect([canChange(r), keepsChanges(r)]).toEqual([false, false]);
    expect(keepsChanges(resolveEditability({ canWrite: true }))).toBe(true);
  });
});
