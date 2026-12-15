import { describe, expect, it } from 'vitest';
import { isPagePath, pageHref, readPageHref } from '../src';

describe('page links', () => {
  it('writes the project and the page file, and a heading anchor after #', () => {
    expect(pageHref('deck', 'slides/s3.html')).toBe('?p=deck&at=slides%2Fs3.html');
    expect(pageHref('guide doc', 'tabs/notes.md', 'risks--fallbacks')).toBe('?p=guide+doc&at=tabs%2Fnotes.md#risks--fallbacks');
    expect(pageHref('canvas')).toBe('?p=canvas');
  });

  it('reads back what it writes, and the unescaped form Claude Code may type', () => {
    expect(readPageHref(pageHref('guide', 'tabs/notes.md', '风险'))).toEqual({ project: 'guide', at: 'tabs/notes.md', anchor: '风险' });
    expect(readPageHref('?p=deck&at=slides/s3.html')).toEqual({ project: 'deck', at: 'slides/s3.html', anchor: null });
    expect(readPageHref('?p=deck')).toEqual({ project: 'deck', at: null, anchor: null });
  });

  it('refuses what is not a page link', () => {
    expect(readPageHref('https://x.dev/?p=deck')).toBeNull();
    expect(readPageHref('?at=slides/s1.html')).toBeNull();
    expect(readPageHref('notes.md#x')).toBeNull();
    expect(readPageHref('?p=deck&at=../secret.txt')?.at).toBeNull();
  });

  it('a page path stays inside the project', () => {
    expect(isPagePath('hero.dc.html')).toBe(true);
    expect(isPagePath('/etc/passwd')).toBe(false);
    expect(isPagePath('a/../../b')).toBe(false);
    expect(isPagePath('javascript:alert(1)')).toBe(false);
  });
});
