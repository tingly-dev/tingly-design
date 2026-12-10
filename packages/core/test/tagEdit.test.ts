import { describe, expect, it } from 'vitest';
import { applyTagEdits, editTag } from '../src/tagEdit';

describe('editTag', () => {
  it('replaces an attribute value and keeps the rest of the tag', () => {
    expect(editTag('<div class="a" data-x="1">', { class: 'b' })).toBe('<div class="b" data-x="1">');
  });

  it('replaces single-quoted and bare attributes with the quoted form', () => {
    expect(editTag("<div class='a'>", { class: 'b' })).toBe('<div class="b">');
    expect(editTag('<div data-seek>', { 'data-seek': '0' })).toBe('<div data-seek="0">');
  });

  it('matches an attribute name whatever its case', () => {
    expect(editTag('<div CLASS="a">', { class: 'b' })).toBe('<div class="b">');
  });

  it('adds a missing attribute before the closing bracket', () => {
    expect(editTag('<div class="a">', { title: 'x' })).toBe('<div class="a" title="x">');
    expect(editTag('<img src="x"/>', { alt: 'y' })).toBe('<img src="x" alt="y"/>');
  });

  it('removes an attribute with null', () => {
    expect(editTag('<div class="a" data-x="1" id="z">', { 'data-x': null })).toBe('<div class="a" id="z">');
    expect(editTag('<div data-seek class="a">', { 'data-seek': null })).toBe('<div class="a">');
  });

  it('writes an empty value bare', () => {
    expect(editTag('<div class="a">', { hidden: '' })).toBe('<div class="a" hidden>');
  });

  it('escapes a double quote in the value, and only that', () => {
    expect(editTag('<div>', { title: 'a"b' })).toBe('<div title="a&quot;b">');
    expect(editTag('<div>', { title: "a'b" })).toBe(`<div title="a'b">`);
  });

  it('applies several attributes in the order given', () => {
    expect(editTag('<div class="a">', { class: 'b', title: 'x' })).toBe('<div class="b" title="x">');
  });
});

describe('applyTagEdits', () => {
  it('applies edits from the end so earlier offsets stay valid', () => {
    const source = '0123456789';
    const edits = [
      { start: 0, end: 1, text: 'A' },
      { start: 8, end: 9, text: 'Z' },
    ];
    expect(applyTagEdits(source, edits)).toBe('A1234567Z9');
  });

  it('takes the edits in any order', () => {
    const source = '<div><span></span></div>';
    const open = source.indexOf('<span>');
    const close = source.indexOf('</span>');
    const edits = [
      { start: close, end: close + '</span>'.length, text: '</b>' },
      { start: open, end: open + '<span>'.length, text: '<b>' },
    ];
    expect(applyTagEdits(source, edits)).toBe('<div><b></b></div>');
  });

  it('leaves the source alone when there is nothing to apply', () => {
    expect(applyTagEdits('abc', [])).toBe('abc');
  });
});
