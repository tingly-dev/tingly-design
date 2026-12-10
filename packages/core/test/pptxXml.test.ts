import { describe, expect, it } from 'vitest';
import { type X, at, child, key, kids, path, walk } from '../src/pptxXml';

function el(uri: string, name: string, attrs: Record<string, string> = {}, children: X[] = []): X {
  return { uri, name, attrs, children, text: '' };
}

const U = 'urn:test';

describe('pptx XML helpers', () => {
  it('keys an attribute by namespace and local name', () => {
    expect(key(U, 'val')).toBe(`{${U}}val`);
    expect(key('', 'val')).toBe('{}val');
  });

  it('reads an attribute in one namespace', () => {
    const n = el(U, 'c', { [`{${U}}val`]: '1', '{}val': '2' });
    expect(at(n, 'val', U)).toBe('1');
    expect(at(n, 'val')).toBe('2');
    expect(at(n, 'missing', U)).toBeUndefined();
    expect(at(undefined, 'val', U)).toBeUndefined();
  });

  it('reads the children of one namespace and name', () => {
    const one = el(U, 'one');
    const two = el(U, 'two');
    const other = el('urn:other', 'one');
    const root = el(U, 'root', {}, [one, two, other]);
    expect(kids(root, U, 'one')).toEqual([one]);
    expect(child(root, U, 'two')).toBe(two);
    expect(child(root, U, 'three')).toBeUndefined();
    expect(kids(undefined, U, 'one')).toEqual([]);
  });

  it('follows a path of child steps', () => {
    const leaf = el(U, 'leaf');
    const mid = el(U, 'mid', {}, [leaf]);
    const root = el(U, 'root', {}, [mid]);
    expect(path(root, [U, 'mid'], [U, 'leaf'])).toBe(leaf);
    expect(path(root, [U, 'nope'])).toBeUndefined();
    expect(path(undefined, [U, 'mid'])).toBeUndefined();
  });

  it('walks depth-first, including the node itself', () => {
    const a = el(U, 'a');
    const b = el(U, 'b', {}, [a]);
    const c = el(U, 'b');
    const root = el(U, 'root', {}, [b, c]);
    expect(walk(root, U, 'b')).toEqual([b, c]);
    expect(walk(root, U, 'root')).toEqual([root]);
    expect(walk(root, U, 'zzz')).toEqual([]);
    expect(walk(undefined, U, 'b')).toEqual([]);
    expect(walk(root, 'urn:other', 'b')).toEqual([]);
  });
});
