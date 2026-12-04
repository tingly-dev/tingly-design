import { describe, expect, it } from 'vitest';
import { classifyLink, isSafeLinkUrl, normalizePageRef, readLinkTarget, type DcElement } from '../src';

/** The attribute reader only looks at the parsed element, so a minimal shape is enough. */
const el = (tag: string, attrs: Record<string, string>): DcElement => ({ tag, attrs: Object.entries(attrs).map(([name, value]) => ({ name, value })) }) as unknown as DcElement;

const SLIDES = ['cover', 'box', 'plan'];
const BOARDS = ['Main.dc.html', 'screens/Home.dc.html'];

describe('what link an element carries', () => {
  it('reads data-goto first, then an anchor href', () => {
    expect(readLinkTarget(el('div', { 'data-goto': 'plan' }))).toBe('plan');
    expect(readLinkTarget(el('a', { href: 'https://example.com' }))).toBe('https://example.com');
    expect(readLinkTarget(el('a', { href: 'plan', 'data-goto': 'box' }))).toBe('box');
    expect(readLinkTarget(el('div', {}))).toBeNull();
    expect(readLinkTarget(el('div', { 'data-goto': '  ' }))).toBeNull();
  });
});

describe('safe URLs', () => {
  it('opens only http, https and mailto', () => {
    for (const ok of ['https://example.com', 'http://a.test/x?y=1', 'mailto:me@example.com']) expect(isSafeLinkUrl(ok)).toBe(true);
    for (const no of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:msgbox', 'file:///etc/passwd', '//example.com', 'not a url']) expect(isSafeLinkUrl(no)).toBe(false);
  });
});

describe('page references', () => {
  it('normalizes prefixes and a slide written as a file', () => {
    expect(normalizePageRef('./plan', 'slides')).toBe('plan');
    expect(normalizePageRef('/slides/plan.html', 'slides')).toBe('plan');
    expect(normalizePageRef('plan.html#top', 'slides')).toBe('plan');
    expect(normalizePageRef('/screens/Home.dc.html', 'design')).toBe('screens/Home.dc.html');
  });
});

describe('classifyLink', () => {
  it('finds a slide by id or by its file name', () => {
    expect(classifyLink('plan', SLIDES, 'slides')).toEqual({ kind: 'page', page: 'plan' });
    expect(classifyLink('slides/plan.html', SLIDES, 'slides')).toEqual({ kind: 'page', page: 'plan' });
  });
  it('finds an artboard, including a legacy relative href from its own folder', () => {
    expect(classifyLink('screens/Home.dc.html', BOARDS, 'design')).toEqual({ kind: 'page', page: 'screens/Home.dc.html' });
    expect(classifyLink('Home.dc.html', BOARDS, 'design', 'screens/Page.dc.html')).toEqual({ kind: 'page', page: 'screens/Home.dc.html' });
  });
  it('reports a missing page and a refused scheme', () => {
    expect(classifyLink('gone', SLIDES, 'slides')).toEqual({ kind: 'invalid', reason: 'missing', raw: 'gone' });
    expect(classifyLink('javascript:alert(1)', SLIDES, 'slides')).toEqual({ kind: 'invalid', reason: 'scheme', raw: 'javascript:alert(1)' });
  });
  it('passes an allowed URL through and ignores nothing at all', () => {
    expect(classifyLink('https://example.com', SLIDES, 'slides')).toEqual({ kind: 'url', url: 'https://example.com' });
    expect(classifyLink('mailto:me@example.com', SLIDES, 'slides')).toEqual({ kind: 'url', url: 'mailto:me@example.com' });
    expect(classifyLink('', SLIDES, 'slides')).toBeNull();
    expect(classifyLink('#section', SLIDES, 'slides')).toBeNull();
    expect(classifyLink(null, SLIDES, 'slides')).toBeNull();
  });
});
