import { describe, expect, it } from 'vitest';
import { Window as HappyWindow } from 'happy-dom';
import { MOVE_MARK, elementMoveHtml, moveElementsAcross, parseDc, rootElement } from '../src';

const document = new HappyWindow().document as unknown as Document;

const board = (body: string) => `<x-dc><helmet><style>body{margin:0}</style></helmet>${body}</x-dc>`;
const A = board('<div style="width:400px;height:300px;position:relative"><h1 style="margin:0">Title</h1><p style="margin:0">One</p><p style="margin:0">Two</p></div>');
const B = board('<div style="width:600px;height:400px"><h2 style="margin:0">Other</h2></div>');

const tidOf = (src: string, tag: string, n = 0) => parseDc(src).elements.filter((e) => e.tag === tag)[n].tid;
const rootTid = (src: string) => rootElement(parseDc(src))!.tid;

describe('moving an element to another artboard', () => {
  it('removes it from the source and inserts it into the target', () => {
    const r = moveElementsAcross({ from: A, to: B, tids: [tidOf(A, 'p')], target: rootTid(B), where: 'last', document });
    expect(parseDc(r.from).elements.filter((e) => e.tag === 'p')).toHaveLength(1);
    const inserted = parseDc(r.to).elements.filter((e) => e.tag === 'p');
    expect(inserted).toHaveLength(1);
    expect(r.to.slice(inserted[0].inner!.start, inserted[0].inner!.end)).toBe('One');
    expect(r.tids).toEqual([inserted[0].tid]);
    expect(r.to).not.toContain(MOVE_MARK);
    expect(r.changed).toBe(true);
  });

  it('writes the page position as an absolute placement', () => {
    const p = tidOf(A, 'p');
    const html = elementMoveHtml(A, p, { left: 12.5, top: 40, width: 160 }, document, 'x');
    expect(html).toContain('position:absolute');
    expect(html).toContain('left:12.5px');
    expect(html).toContain('top:40px');
    expect(html).toContain('width:160px');
    expect(html).toContain('margin:0');
    expect(html).toContain(`${MOVE_MARK}="x"`);
  });

  it('keeps the elements in the order they were given', () => {
    const tids = [tidOf(A, 'p', 1), tidOf(A, 'p', 0)];
    const r = moveElementsAcross({ from: A, to: B, tids, target: rootTid(B), where: 'last', document });
    const texts = parseDc(r.to).elements.filter((e) => e.tag === 'p').map((e) => r.to.slice(e.inner!.start, e.inner!.end));
    expect(texts).toEqual(['Two', 'One']);
  });

  it('copies without touching the source', () => {
    const r = moveElementsAcross({ from: A, to: B, tids: [tidOf(A, 'h1')], target: rootTid(B), where: 'last', cut: false, document });
    expect(r.from).toBe(A);
    expect(parseDc(r.to).elements.filter((e) => e.tag === 'h1')).toHaveLength(1);
  });

  it('makes a static target root relative before placing into it', () => {
    const r = moveElementsAcross({ from: A, to: B, tids: [tidOf(A, 'p')], target: rootTid(B), where: 'last', placement: { left: 5, top: 6 }, relativeRoot: true, document });
    const root = rootElement(parseDc(r.to))!;
    expect(r.to.slice(root.startTag.start, root.startTag.end)).toContain('position:relative');
  });

  it('inserts before or after a target element', () => {
    const before = moveElementsAcross({ from: A, to: B, tids: [tidOf(A, 'p')], target: tidOf(B, 'h2'), where: 'before', document });
    const order = parseDc(before.to).elements.filter((e) => e.tag === 'p' || e.tag === 'h2').map((e) => e.tag);
    expect(order).toEqual(['p', 'h2']);
    const after = moveElementsAcross({ from: A, to: B, tids: [tidOf(A, 'p')], target: tidOf(B, 'h2'), where: 'after', document });
    expect(parseDc(after.to).elements.filter((e) => e.tag === 'p' || e.tag === 'h2').map((e) => e.tag)).toEqual(['h2', 'p']);
  });
});
