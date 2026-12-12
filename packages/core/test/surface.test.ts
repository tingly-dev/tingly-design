import { describe, expect, it } from 'vitest';
import { BUILTIN_SURFACES, resolveSurface, surfaceSearch } from '../src';

describe('product surfaces', () => {
  it.each([
    ['', 'portal'], ['?kind=slides&p=', 'portal'], ['?surface=unknown', 'portal'],
    ['?p=a', 'console'], ['?kind=slides&preview=1&p=a', 'preview'],
    ['?preview=1', 'preview'], ['?preview=1&kind=unknown', 'preview'],
    ['?p=a&preview=1&presenter=1', 'console'], ['?preview=1&presenter=1', 'portal'],
  ])('mounts %s as %s', (search, id) => expect(resolveSurface(search).definition.id).toBe(id));

  it('keeps a restricted preview read-only even for an excluded kind', () => {
    const preview = { ...BUILTIN_SURFACES.preview, id: 'docs-only', kinds: ['docs'] as const };
    const route = resolveSurface('?kind=slides&preview=1&p=a', [preview]);
    expect(route).toMatchObject({ definition: { id: 'docs-only' }, requested: 'slides', kind: null, project: 'a', active: true });
    expect(resolveSurface('?kind=docs&preview=1', [preview]).kind).toBe('docs');
    expect(resolveSurface('?p=a', [preview]).definition.id).toBe('console');
  });

  it('matches a branded console only within the console mount', () => {
    const product = { ...BUILTIN_SURFACES.console, id: 'custom', matches: (q: URLSearchParams) => q.has('custom') };
    expect(resolveSurface('?p=a&custom', [product]).definition).toBe(product);
    expect(resolveSurface('?p=a', [product]).definition.id).toBe('console');
    expect(resolveSurface('?p=a&custom&preview=1', [product]).definition.id).toBe('preview');
  });

  it('routes host opens by valid search, then project, then surface hint', () => {
    const search = '?kind=slides&preview=1&slide=2';
    expect(surfaceSearch({ search, project: 'a', surface: 'portal' })).toBe(search);
    expect(surfaceSearch({ search: '?p=b&tab=2', project: 'a', surface: 'preview' })).toBe('?p=b&tab=2');
    expect(surfaceSearch({ search: '?preview=1', project: 'a', surface: 'preview' })).toBe('?p=a');
    expect(surfaceSearch({ project: 'a', surface: 'unknown' })).toBe('?p=a');
    expect(surfaceSearch({ surface: 'preview' })).toBeNull();
    expect(surfaceSearch({ surface: 'console', project: '' })).toBeNull();
    expect(surfaceSearch({ project: '../bad' })).toBeNull();
    expect(surfaceSearch({ surface: 'portal' })).toBe('');
    expect(surfaceSearch({ surface: 'unknown' })).toBe('');
    expect(surfaceSearch({})).toBe('');
  });
});
